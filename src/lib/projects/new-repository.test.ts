import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Db } from "@/db";
import * as schema from "@/db/schema";
import { saveUserTokens } from "@/lib/auth/tokens";
import { GitHubRequestError, type Owner } from "@/lib/github-app";

import { createRepositoryProject, listOwners, type NewRepositoryDeps } from "./new-repository";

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
    accessToken: "user-token", refreshToken: "refresh", accessExpiresAt: later, refreshExpiresAt: later,
  });
});

const owner = (login: string, organization = false, canCreate = true): Owner =>
  ({ installationId: 3, login, organization, canCreate, settingsUrl: "" });

function deps(app: Partial<NewRepositoryDeps["app"]> = {}): NewRepositoryDeps {
  return {
    db,
    github: { exchangeCode: vi.fn(), refresh: vi.fn(), getUser: vi.fn() },
    clone: vi.fn(async () => {}),
    sandboxes: { ensure: vi.fn(async () => {}), remove: vi.fn(async () => {}) },
    app: {
      listOwners: vi.fn(async () => [owner("zeta", true), owner("Ada"), owner("bob"), owner("locked", true, false)]),
      createRepository: vi.fn(async () => ({ id: 7, fullName: "Ada/new" })),
      listRepositories: vi.fn(async () => [
        { id: 7, installationId: 3, fullName: "Ada/new", defaultBranch: "main", private: true, pushedAt: null },
      ]),
      listBranches: vi.fn(async () => ["main"]),
      createCloneToken: vi.fn(async () => "install-token"),
      revokeToken: vi.fn(async () => {}),
      ...app,
    },
  };
}

const input = { owner: "Ada", name: "new", description: "", private: true };

describe("createRepositoryProject", () => {
  it("lists the user's own account and organizations only", async () => {
    expect((await listOwners(deps(), userId)).map((o) => o.login)).toEqual(["Ada", "locked", "zeta"]);
  });

  it("creates the repository, then a project on its own branch", async () => {
    const d = deps();
    const project = await createRepositoryProject(d, userId, input);
    expect(d.app.createRepository).toHaveBeenCalledWith("user-token", owner("Ada"), { name: "new", description: "", private: true });
    expect(project).toMatchObject({ repository: "Ada/new", baseBranch: "main" });
    expect(project.workingBranch).not.toBe("main");
  });

  it.each([
    ["an account without the permission", { owner: "locked" }],
    ["another person's account", { owner: "bob" }],
    ["a name GitHub would change", { name: "my repo" }],
  ])("refuses %s", async (_, change) => {
    const d = deps();
    await expect(createRepositoryProject(d, userId, { ...input, ...change })).rejects.toThrow();
    expect(d.app.createRepository).not.toHaveBeenCalled();
  });

  it("shows GitHub's reason when it refuses", async () => {
    const d = deps({ createRepository: vi.fn(async () => { throw new GitHubRequestError("name already exists"); }) });
    await expect(createRepositoryProject(d, userId, input)).rejects.toThrow("name already exists");
  });

  it("says the repository exists when only the project failed", async () => {
    const d = deps({ listRepositories: vi.fn(async () => []) });
    await expect(createRepositoryProject(d, userId, input)).rejects.toThrow("Ada/new was created");
  });
});
