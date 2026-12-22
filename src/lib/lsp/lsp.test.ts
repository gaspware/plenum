import { PassThrough } from "node:stream";

import { afterEach, describe, expect, it, vi } from "vitest";

import { applyEdits } from "./edits";
import { ask, MissingServerError, pathOf, stopLanguageServers, type LspSandbox, type Question } from "./server";
import { frame, reader } from "./wire";

describe("framing", () => {
  it("reassembles split messages and gives up on nonsense", () => {
    const seen: unknown[] = [];
    let broken = false;
    const read = reader((m) => seen.push(m), () => (broken = true));
    const bytes = Buffer.from(frame({ a: "é" }) + frame({ b: 1 }));
    for (const byte of bytes) read(Buffer.from([byte]));
    expect(seen).toEqual([{ a: "é" }, { b: 1 }]);
    read(Buffer.from("Content-Length: 99999999999\r\n\r\n"));
    expect(broken).toBe(true);
  });
});

describe("edits", () => {
  it("applies several on their original positions, keeping BOM and line endings", () => {
    const at = (line: number, from: number, to: number) =>
      ({ start: { line, character: from }, end: { line, character: to }, newText: "sum" });
    expect(applyEdits("\uFEFFtotal()\r\ntotal + total\r\n", [at(0, 0, 5), at(1, 0, 5), at(1, 8, 13)]))
      .toBe("\uFEFFsum()\r\nsum + sum\r\n");
    expect(() => applyEdits("a", [at(5, 0, 1)])).toThrow();
  });
});

it("keeps server paths inside the workspace", () => {
  expect(pathOf("file:///workspace/src/a%20b.ts")).toBe("src/a b.ts");
  for (const uri of ["file:///etc/passwd", "file:///workspace/%2e%2e/etc/passwd", "file:///workspace/", "http://x/workspace/a", 3]) {
    expect(pathOf(uri)).toBeNull();
  }
});

const checkout = "00000000-0000-4000-8000-000000000000";

/** A language server that answers with `answers[method]` and records what it was told. */
function fake(answers: Record<string, unknown>, files: Record<string, string> = {}) {
  const told: { method: string; params: { textDocument?: { uri: string } } }[] = [];
  const written: Record<string, string> = {};
  const stream = new PassThrough();
  const output = new PassThrough();
  const receive = reader((message) => {
    told.push(message as never);
    const { id, method } = message as { id?: number; method: string };
    if (id !== undefined) output.write(frame({ jsonrpc: "2.0", id, result: answers[method] ?? null }));
  }, () => {});
  stream.write = ((data: string) => (receive(Buffer.from(data)), true)) as typeof stream.write;
  stream.on = ((event: string, listener: (...args: unknown[]) => void) => (output.on(event, listener), stream)) as typeof stream.on;
  const sandbox = {
    ensure: async () => {},
    exec: async () => ({ exitCode: 0, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), truncated: false, timedOut: false }),
    readFile: async (_id: string, path: string) => Buffer.from(files[path] ?? ""),
    writeFile: vi.fn(async (_id: string, path: string, content: string | Buffer) => void (written[path] = String(content))),
    languageServer: vi.fn(async () => stream),
    stopLanguageServers: vi.fn(async () => {}),
  } satisfies LspSandbox;
  return { sandbox, told, written };
}

const question = (more: Partial<Question>): Question =>
  ({ kind: "hover", path: "a.ts", text: "total", position: { line: 0, character: 2 }, ...more });
const uri = (path: string) => `file:///workspace/${path}`;
const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } };

afterEach(() => stopLanguageServers());

describe("language server", () => {
  it("starts once, sends text only when it changed, and returns plain text", async () => {
    const { sandbox, told } = fake({ "textDocument/hover": { contents: { kind: "plaintext", value: "const total" } } });
    expect(await ask(sandbox, checkout, question({}))).toEqual({ text: "const total" });
    await ask(sandbox, checkout, question({}));
    await ask(sandbox, checkout, question({ text: "totals" }));
    expect(sandbox.languageServer).toHaveBeenCalledOnce();
    expect(told.map((m) => m.method).filter((m) => m.startsWith("textDocument/did")))
      .toEqual(["textDocument/didOpen", "textDocument/didChange"]);
  });

  it("renames on disk, and refuses unsaved files and dependencies", async () => {
    const changes = (path: string) => ({ changes: { [uri(path)]: [{ range, newText: "sum" }] } });
    const { sandbox, written } = fake({ "textDocument/rename": changes("b.ts") }, { "b.ts": "total;\n" });
    await expect(ask(sandbox, checkout, question({ kind: "rename", newName: "sum", unsaved: ["b.ts"] }))).rejects.toThrow("Save b.ts");
    expect(await ask(sandbox, checkout, question({ kind: "rename", newName: "sum" }))).toEqual({ renamed: ["b.ts"] });
    expect(written).toEqual({ "b.ts": "sum;\n" });
    await stopLanguageServers();
    const dependency = fake({ "textDocument/rename": changes("node_modules/x/i.d.ts") });
    await expect(ask(dependency.sandbox, checkout, question({ kind: "rename", newName: "s" }))).rejects.toThrow("dependency");
    expect(dependency.sandbox.writeFile).not.toHaveBeenCalled();
  });

  it("runs a server of its own for Python", async () => {
    const { sandbox, told } = fake({});
    await ask(sandbox, checkout, question({}));
    await ask(sandbox, checkout, question({ path: "a.py" }));
    await ask(sandbox, checkout, question({}));
    expect(sandbox.languageServer.mock.calls.map((call) => (call as unknown[])[2])).toEqual(["typescript", "python"]);
    expect(told.filter((m) => m.method === "textDocument/didChange")).toHaveLength(1);
  });

  it("says when the sandbox image has no server", async () => {
    const { sandbox } = fake({});
    sandbox.languageServer.mockResolvedValueOnce(null as never);
    await expect(ask(sandbox, checkout, question({}))).rejects.toThrow(MissingServerError);
  });
});
