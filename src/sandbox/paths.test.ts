import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { workspacePath } from "./paths";

describe("workspacePath", () => {
  it.each(["..", "../x", "a/../../x", "/etc/passwd", "a\0b"])("rejects %j", (input) => {
    expect(() => workspacePath(input)).toThrow();
  });

  it("normalizes paths inside the workspace", () => {
    expect(workspacePath("src/./a/../b.ts")).toBe("src/b.ts");
    expect(workspacePath("..a")).toBe("..a");
    expect(workspacePath("")).toBe(".");
  });
});

describe("fsop", () => {
  const script = fileURLToPath(new URL("../../sandbox/fsop.mjs", import.meta.url));
  let dir: string;
  let root: string;

  const run = (op: string, file: string, input = "") =>
    spawnSync("node", [script, op, root, file, op === "write" ? String(Buffer.byteLength(input)) : "100"], {
      input,
      encoding: "utf8",
    });

  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), "plenum-"));
    root = path.join(dir, "workspace");
    mkdirSync(root);
    writeFileSync(path.join(dir, "secret"), "secret");
    symlinkSync(dir, path.join(root, "out"));
    symlinkSync(path.join(dir, "created"), path.join(root, "dangling"));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("writes into new folders and reads back", () => {
    expect(run("write", "a/b.txt", "héllo").status).toBe(0);
    expect(run("read", "a/b.txt").stdout).toBe("héllo");
  });

  it.each(["../secret", "out/secret", "dangling"])("refuses to read %s", (file) => {
    const result = run("read", file);
    expect(result.status).toBe(2);
    expect(result.stdout).toBe("");
  });

  it.each(["../secret", "out/secret", "out/new/file", "dangling"])("refuses to write %s", (file) => {
    expect(run("write", file, "changed").status).toBe(2);
    expect(readFileSync(path.join(dir, "secret"), "utf8")).toBe("secret");
    expect(() => readFileSync(path.join(dir, "created"))).toThrow();
  });
});
