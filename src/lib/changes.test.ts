import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ChangesError, commitChanges, diffChanges, discardChanges, type ChangesSandbox } from "./changes";

let dir: string;
const project = { id: "p1", workingBranch: "plenum/x" };
const author = { name: "Ada L", email: "1+ada@users.noreply.github.com" };

const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
const write = (file: string, text: string) => writeFileSync(path.join(dir, file), text);

/** Runs the commands against a real repository on this machine. */
const sandbox: ChangesSandbox = {
  ensure: async () => {},
  exec: async (_, [command, ...args], options) => {
    const result = spawnSync(command, args, { cwd: dir, input: options?.stdin });
    return { exitCode: result.status!, stdout: result.stdout, stderr: result.stderr, truncated: false, timedOut: false };
  },
};

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "changes-"));
  git("init", "--quiet", "-b", project.workingBranch);
  git("config", "author.name", "Someone else");
  write(".gitignore", "ignored\n");
  write("a.txt", "one\n");
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "--quiet", "-m", "first");
  write("a.txt", "two\n");
  write("new.txt", "fresh\n");
  write("ignored", "keep");
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("changes", () => {
  it("shows edits and new files without staging them", async () => {
    const { diff } = await diffChanges(sandbox, project);
    expect(diff).toContain("+two");
    expect(diff).toContain("+fresh");
    expect(diff).not.toContain("keep");
    expect(git("diff", "--cached")).toBe("");
  });

  it("discards back to the last commit and keeps ignored files", async () => {
    await discardChanges(sandbox, project);
    expect(readFileSync(path.join(dir, "a.txt"), "utf8")).toBe("one\n");
    expect(existsSync(path.join(dir, "new.txt"))).toBe(false);
    expect(existsSync(path.join(dir, "ignored"))).toBe(true);
  });

  it("commits everything on the working branch as the user", async () => {
    const commit = await commitChanges(sandbox, project, author, "Change things");
    expect(git("log", "-1", "--format=%h|%an|%ae|%cn|%s")).toBe(
      `${commit}|${author.name}|${author.email}|${author.name}|Change things`,
    );
    expect(git("status", "--porcelain")).toBe("");
  });

  it("commits and discards only the picked files", async () => {
    write("other.txt", "later\n");
    await commitChanges(sandbox, project, author, "One file", ["new.txt"]);
    expect(git("show", "--name-only", "--format=")).toBe("new.txt");
    await discardChanges(sandbox, project, ["a.txt", "other.txt"]);
    expect(git("status", "--porcelain")).toBe("");
    await expect(commitChanges(sandbox, project, author, "x", ["../etc"])).rejects.toThrow("Refresh");
  });

  it("refuses when the workspace is on another branch", async () => {
    git("switch", "--quiet", "-c", "main");
    await expect(commitChanges(sandbox, project, author, "x")).rejects.toThrow(ChangesError);
    await expect(discardChanges(sandbox, project)).rejects.toThrow(ChangesError);
    expect(readFileSync(path.join(dir, "a.txt"), "utf8")).toBe("two\n");
  });
});
