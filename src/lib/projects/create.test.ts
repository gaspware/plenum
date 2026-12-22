import { generateKeyPairSync, createVerify } from "node:crypto";

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Db } from "@/db";
import * as schema from "@/db/schema";
import { saveUserTokens } from "@/lib/auth/tokens";
import { appJwt, GitHubConfigError, } from "@/lib/github-app";

import { createProject, listProjects, type ProjectDeps } from "./create";

let db: Db;
let userId: string;

beforeAll(async () => {
  process.env.APP_ENCRYPTION_KEY = "test-key-that-is-at-least-32-characters";
  const instance = drizzle(new PGlite(), { schema, casing: "snake_case" });
  await migrate(instance, { migrationsFolder: "drizzle" });
  db = instance;
});

beforeEach(async () => {
  await db.delete(schema.users);
  const [user] = await db.insert(schema.users).values({ githubId: 1, login: "ada" }).returning();
  userId = user.id;
  const later = new Date(Date.now() + 3_600_000);
  await saveUserTokens(db, userId, {
    accessToken: "user-token",
    refreshToken: "refresh",
    accessExpiresAt: later,
    refreshExpiresAt: later,
  });
});

const app: ProjectDeps["app"] = {
  listBranches: vi.fn(async () => ["main", "dev"]),
  listRepositories: vi.fn(async () => [{ id: 7, installationId: 3, fullName: "ada/repo", defaultBranch: "main", private: false, pushedAt: null }]),
  createCloneToken: vi.fn(async () => "install-token"),
  revokeToken: vi.fn(async () => {}),
};

const deps = (overrides: Partial<ProjectDeps> = {}) => ({
  db,
  app,
  github: { exchangeCode: vi.fn(), refresh: vi.fn(), getUser: vi.fn() },
  clone: vi.fn(async () => {}),
  sandboxes: { ensure: vi.fn(async () => {}), remove: vi.fn(async () => {}) },
  ...overrides,
});

describe("createProject", () => {
  it("clones with a token for that repository, then stores the project", async () => {
    const d = deps();
    const project = await createProject(d, userId, { repositoryId: 7, from: "main" });

    expect(app.createCloneToken).toHaveBeenCalledWith(3, 7);
    expect(d.clone).toHaveBeenCalledWith(expect.objectContaining({
      projectId: project.id,
      url: "https://github.com/ada/repo.git",
      workingBranch: project.workingBranch,
      token: "install-token",
    }));
    expect(d.sandboxes.ensure).toHaveBeenCalledWith(project.id);
    expect(app.revokeToken).toHaveBeenCalledWith("install-token");
    expect(project.workingBranch).toMatch(/^plenum\/[0-9a-f]{8}$/);
    expect(await listProjects(db, userId)).toHaveLength(1);
  });

  it("continues on an existing branch, with the default branch as base", async () => {
    const d = deps();
    const project = await createProject(d, userId, { repositoryId: 7, branch: "dev" });

    expect(d.clone).toHaveBeenCalledWith(expect.objectContaining({ baseBranch: "dev", workingBranch: "dev" }));
    expect(project).toMatchObject({ baseBranch: "main", workingBranch: "dev", homeBranch: "dev" });
  });

  it("creates a named branch from the chosen one, but never over an existing or default branch", async () => {
    const d = deps();
    const project = await createProject(d, userId, { repositoryId: 7, newBranch: "feature/x", from: "dev" });

    expect(d.clone).toHaveBeenCalledWith(expect.objectContaining({ baseBranch: "dev", workingBranch: "feature/x" }));
    expect(project).toMatchObject({ baseBranch: "dev", workingBranch: "feature/x" });
    await expect(createProject(d, userId, { repositoryId: 7, newBranch: "dev" })).rejects.toThrow("branch-exists");
    await expect(createProject(d, userId, { repositoryId: 7, branch: "main" })).rejects.toThrow("default-branch");
    await expect(createProject(d, userId, { repositoryId: 7, newBranch: "main" })).rejects.toThrow("default-branch");
  });

  it("refuses a repository outside the user's list, and a bad branch", async () => {
    const d = deps();
    await expect(createProject(d, userId, { repositoryId: 8, from: "main" })).rejects.toThrow("repository");
    await expect(createProject(d, userId, { repositoryId: 7, from: "--x" })).rejects.toThrow("branch");
    expect(d.clone).not.toHaveBeenCalled();
  });

  it("removes the sandbox and stores nothing when the clone fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const d = deps({ clone: vi.fn(async () => { throw new Error("no such branch"); }) });
    await expect(createProject(d, userId, { repositoryId: 7, branch: "nope" })).rejects.toThrow("clone");
    expect(d.sandboxes!.remove).toHaveBeenCalled();
    expect(await listProjects(db, userId)).toHaveLength(0);
  });
});

describe("appJwt", () => {
  it("is signed by the app key, also when its newlines are escaped", () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs1", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });
    const [header, payload, signature] = appJwt("42", privateKey.replaceAll("\n", "\\n")).split(".");
    expect(JSON.parse(Buffer.from(payload, "base64url").toString()).iss).toBe("42");
    expect(createVerify("RSA-SHA256").update(`${header}.${payload}`).verify(publicKey, signature, "base64url")).toBe(true);
  });

  it("names the variable when the key cannot be read", () => {
    expect(() => appJwt("42", "-----BEGIN RSA PRIVATE KEY-----")).toThrow(GitHubConfigError);
    expect(() => appJwt("42", "-----BEGIN RSA PRIVATE KEY-----")).toThrow("GITHUB_APP_PRIVATE_KEY");
  });
});
