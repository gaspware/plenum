import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { copyCheckout } from "./threads";
import type { Workspace } from "./tools";

let dir: string;

const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
const write = (file: string, text: string) => writeFileSync(path.join(dir, file), text);
const read = (file: string) => readFileSync(path.join(dir, file), "utf8");

const sandbox: Workspace = {
  ensure: async () => {},
  stop: async () => {},
  exec: async (_, [command, ...args]) => {
    const result = spawnSync(command, args, { cwd: dir });
    return { exitCode: result.status!, stdout: result.stdout, stderr: result.stderr, truncated: false, timedOut: false };
  },
  readFile: async (_, file) => readFileSync(path.join(dir, file)),
  writeFile: async (_, file, content) => writeFileSync(path.join(dir, file), content),
};

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "threads-"));
  git("init", "--quiet");
  write("a.txt", "one\ntwo\nthree\n");
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "--quiet", "-m", "c");
  // Uncommitted work the copy must start from.
  write("draft.txt", "draft\n");
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("a second builder's copy", () => {
  it("starts from uncommitted work and brings its changes back", async () => {
    const copy = await copyCheckout(sandbox, "w", "t1");
    expect((await copy.sandbox.readFile("w", "draft.txt")).toString()).toBe("draft\n");
    await copy.sandbox.writeFile("w", "new.txt", "new\n");
    await copy.sandbox.writeFile("w", "a.txt", "ONE\ntwo\nthree\n");
    expect(read("a.txt")).toBe("one\ntwo\nthree\n");
    expect(await copy.merge()).toBe("");
    await copy.remove();
    expect([read("a.txt"), read("new.txt")]).toEqual(["ONE\ntwo\nthree\n", "new\n"]);
    expect(existsSync(path.join(dir, ".plenum-threads"))).toBe(false);
    // The index is left as it was.
    expect(git("status", "--short")).toBe("M a.txt\n?? draft.txt\n?? new.txt");
  });

  it("marks conflicts with what changed meanwhile", async () => {
    const copy = await copyCheckout(sandbox, "w", "t1");
    write("a.txt", "mine\ntwo\nthree\n");
    await copy.sandbox.writeFile("w", "a.txt", "theirs\ntwo\nthree\n");
    expect(await copy.merge()).toContain("a.txt");
    expect(read("a.txt")).toContain("<<<<<<<");
  });
});
