import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { EMPTY_FOLDERS } from "@/lib/files";

import { TREE_OPS } from "./tree-ops";

let dir: string;
let root: string;
const at = (file: string) => path.join(root, file);
const run = (op: string, from: string, to = "") => spawnSync("node", ["-e", TREE_OPS, op, root, from, to], { encoding: "utf8" });

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "plenum-"));
  root = path.join(dir, "workspace");
  mkdirSync(path.join(root, ".git"), { recursive: true });
  writeFileSync(path.join(dir, "secret"), "secret");
  symlinkSync(dir, at("out"));
  symlinkSync(at(".git"), at("gitlink"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("tree operations", () => {
  it("creates, renames and deletes, without overwriting", () => {
    expect(run("create", "a/b.txt").status).toBe(0);
    writeFileSync(at("a/b.txt"), "mine");
    expect(run("create", "a/b.txt").status).toBe(3);
    expect(run("create", "c.txt").status).toBe(0);
    expect(run("rename", "c.txt", "a/b.txt").status).toBe(3);
    expect(readFileSync(at("a/b.txt"), "utf8")).toBe("mine");
    expect(run("rename", "a", "a/inside").stderr).toContain("into itself");
    expect(run("rename", "a", "moved/a").status).toBe(0);
    expect(readFileSync(at("moved/a/b.txt"), "utf8")).toBe("mine");
    expect(run("mkdir", "empty").status).toBe(0);
    expect(run("delete", "moved").status).toBe(0);
    expect(existsSync(at("moved"))).toBe(false);
  });

  it.each(["../secret", "out/secret", ".git", ".git/config", "gitlink/config", "."])("refuses to delete %s", (file) => {
    expect(run("delete", file).status).toBe(2);
    expect(existsSync(at(".git"))).toBe(true);
    expect(existsSync(path.join(dir, "secret"))).toBe(true);
  });

  it("refuses to move or create outside, and deletes a link rather than what it points to", () => {
    writeFileSync(at("in.txt"), "");
    expect(run("rename", "in.txt", "out/in.txt").status).toBe(2);
    expect(run("create", "out/new").status).toBe(2);
    expect(run("delete", "out").status).toBe(0);
    expect(existsSync(path.join(dir, "secret"))).toBe(true);
  });

  it("lists empty folders that git does not ignore", () => {
    rmSync(at(".git"), { recursive: true });
    spawnSync("git", ["init", "-q"], { cwd: root });
    writeFileSync(at(".gitignore"), "build/\n");
    for (const folder of ["build", "plain", "nested/deep", "with space"]) mkdirSync(at(folder), { recursive: true });
    const { stdout } = spawnSync("sh", ["-c", EMPTY_FOLDERS], { cwd: root, encoding: "utf8" });
    const found = stdout.split("\0").filter(Boolean).sort();
    expect(found).toEqual(["./empty", "./nested/deep", "./plain", "./with space"]);
  });
});
