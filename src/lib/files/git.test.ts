import { execFileSync } from "node:child_process";
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, expect, it } from "vitest";

import { committedContent, gitStatus } from "./git";

const root = mkdtempSync(join(tmpdir(), "plenum-git-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const sandbox = {
  exec: async (_id: string, [command, ...args]: string[]) => {
    const done = (exitCode: number, stdout: Buffer) =>
      ({ exitCode, stdout, stderr: Buffer.alloc(0), truncated: false, timedOut: false });
    try {
      return done(0, execFileSync(command, args, { cwd: root, stdio: ["ignore", "pipe", "ignore"] }));
    } catch {
      return done(1, Buffer.alloc(0));
    }
  },
};
const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root });

it("marks changes and reads the committed text", async () => {
  git("init", "-q");
  for (const name of ["kept", "edited", "gone", "old name"]) writeFileSync(join(root, name), `${name}\n`.repeat(5));
  git("add", "-A");
  git("commit", "-qm", "one");
  writeFileSync(join(root, "edited"), "changed\n");
  writeFileSync(join(root, "new"), "n\n");
  rmSync(join(root, "gone"));
  renameSync(join(root, "old name"), join(root, "moved"));
  git("add", "moved", "old name");

  expect(await gitStatus(sandbox, "p")).toEqual({
    edited: { mark: "M" }, new: { mark: "U" }, gone: { mark: "D" }, moved: { mark: "R", from: "old name" },
  });
  expect(await committedContent(sandbox, "p", "edited")).toBe("edited\n".repeat(5));
  expect(await committedContent(sandbox, "p", "new")).toBeNull();
});
