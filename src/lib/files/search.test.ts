import { describe, expect, it, vi } from "vitest";

import { fileVersion } from "@/sandbox";

import { replaceInFiles, searchFiles, searchOptions } from "./search";

const id = "00000000-0000-4000-8000-000000000000";
const result = (stdout: string, exitCode = 0, stderr = "") => ({
  exitCode, stdout: Buffer.from(stdout), stderr: Buffer.from(stderr), truncated: false, timedOut: false,
});
const options = searchOptions({ query: "b" })!;
const match = (path: string, text: string, start: number, end: number) =>
  JSON.stringify({ type: "match", data: { path: { text: path }, lines: { text }, line_number: 3, submatches: [{ start, end }] } });

describe("search", () => {
  it("refuses empty, multi-line and oversized input", () => {
    for (const body of [null, {}, { query: "" }, { query: "a\nb" }, { query: "a", include: 1 }]) {
      expect(searchOptions(body)).toBeNull();
    }
  });

  it("passes input as arguments and reports places in editor units", async () => {
    const long = `${"x".repeat(100)}é b\n`;
    const exec = vi.fn(async (_id: string, command: string[]) =>
      command[0] === "rg"
        ? result([match("./a.ts", "é b\r\n", 3, 4), match("./a.ts", long, 103, 104), ""].join("\n"))
        : result(`${"f".repeat(64)}  a.ts\0`));
    const found = await searchFiles(
      { exec, readFile: vi.fn(), writeFile: vi.fn() }, id, { ...options, query: "-b $(x)", include: "*.ts, src/**" },
    );
    const [short, cut] = found.files[0].matches;
    expect(short).toEqual({ line: 3, column: 2, preview: "é b", start: 2, end: 3 });
    expect(cut.column).toBe(102);
    expect(cut.preview.slice(cut.start, cut.end)).toBe("b");
    const [command] = exec.mock.calls.map((call) => call[1]);
    expect(command).toEqual(expect.arrayContaining(["--fixed-strings", "--regexp=-b $(x)", "--glob=*.ts", "--glob=src/**"]));
  });

  it("shows what ripgrep says about a bad pattern", async () => {
    const exec = vi.fn(async () => result("", 2, "regex parse error"));
    await expect(searchFiles({ exec, readFile: vi.fn(), writeFile: vi.fn() }, id, options)).rejects.toThrow("regex parse error");
  });

  it("does not replace in a file that changed", async () => {
    const exec = vi.fn(async () => result("new\n"));
    const writeFile = vi.fn(async () => {});
    const sandbox = { exec, writeFile, readFile: async () => Buffer.from("old") };
    const done = await replaceInFiles(sandbox, id, options, "$1", [
      { path: "stale", version: "0" }, { path: "a", version: fileVersion(Buffer.from("old")) },
    ]);
    expect(done).toEqual({ replaced: ["a"], failed: [{ path: "stale", reason: "It changed since the search." }] });
    expect(writeFile).toHaveBeenCalledExactlyOnceWith(id, "a", Buffer.from("new"), fileVersion(Buffer.from("old")));
  });
});
