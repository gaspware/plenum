import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { CLONE_SCRIPT, cloneRepository } from "./clone";
import { Sandboxes } from "./index";

const TOKEN = "ghs_secretsecretsecret";
const root = mkdtempSync(path.join(tmpdir(), "plenum-clone-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd }).toString().trim();

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const file = path.join(dir, name);
    return statSync(file).isDirectory() ? files(file) : [file];
  });

describe("CLONE_SCRIPT", () => {
  it("creates the working branch and leaves no token behind", () => {
    const origin = path.join(root, "origin");
    const workspace = path.join(root, "workspace");
    mkdirSync(origin);
    mkdirSync(workspace);
    git(origin, "init", "--quiet", "--initial-branch=main");
    git(origin, "commit", "--quiet", "--allow-empty", "-m", "start");

    execFileSync("sh", ["-c", CLONE_SCRIPT, "clone", `file://${origin}`, "main", "plenum/abc"], {
      cwd: workspace,
      input: `${TOKEN}\n`,
    });

    expect(git(workspace, "branch", "--show-current")).toBe("plenum/abc");
    const encoded = Buffer.from(`x-access-token:${TOKEN}`).toString("base64");
    for (const file of files(workspace)) {
      const content = readFileSync(file, "latin1");
      expect(content).not.toContain(TOKEN);
      expect(content).not.toContain(encoded);
    }
  });

  it("stays on an existing branch when that is the working branch", () => {
    const origin = path.join(root, "origin");
    const workspace = path.join(root, "existing");
    mkdirSync(workspace);
    git(origin, "branch", "dev");

    execFileSync("sh", ["-c", CLONE_SCRIPT, "clone", `file://${origin}`, "dev", "dev"], {
      cwd: workspace,
      input: `${TOKEN}\n`,
    });

    expect(git(workspace, "branch", "--show-current")).toBe("dev");
  });
});

/** Needs Docker, the sandbox image, and github.com; CI's compose job sets SANDBOX_IT. */
describe.runIf(process.env.SANDBOX_IT)("cloneRepository", () => {
  const projectId = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

  it("fills the volume that the sandbox then mounts", { timeout: 120_000 }, async () => {
    const sandboxes = new Sandboxes();
    try {
      await cloneRepository({
        projectId,
        url: "https://github.com/octocat/Hello-World.git",
        baseBranch: "master",
        workingBranch: "plenum/it",
        token: "", // Public repository.
      });
      await sandboxes.ensure(projectId);
      const result = await sandboxes.exec(projectId, ["git", "status", "--branch", "--porcelain"]);
      expect(result.stdout.toString()).toBe("## plenum/it\n");
    } finally {
      await sandboxes.remove(projectId);
    }
  });
});
