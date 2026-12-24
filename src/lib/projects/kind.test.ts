import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { Db } from "@/db";
import * as schema from "@/db/schema";
import { TerminalProjectError, startRun } from "@/lib/runs/engine";

import { newProjectKind, setProjectKind } from "./kind";

let db: Db;
let userId: string;
let projectId: string;

beforeAll(async () => {
  const instance = drizzle(new PGlite(), { schema, casing: "snake_case" });
  await migrate(instance, { migrationsFolder: "drizzle" });
  db = instance;
  [{ id: userId }] = await db.insert(schema.users).values({ githubId: 1, login: "ada" }).returning();
  [{ id: projectId }] = await db.insert(schema.projects)
    .values({ userId, repository: "ada/repo", baseBranch: "main", workingBranch: "plenum/x" }).returning();
});

afterEach(() => vi.unstubAllEnvs());

const kind = async () => (await db.select().from(schema.projects).where(eq(schema.projects.id, projectId)))[0].kind;

describe("project kinds", () => {
  it("only offers Claude Code where the server has it", async () => {
    expect(newProjectKind("terminal")).toBe("plenum");
    await expect(setProjectKind(db, projectId, "terminal")).rejects.toThrow("not turned on");
    vi.stubEnv("CLAUDE_CODE", "1");
    expect(newProjectKind("terminal")).toBe("terminal");
  });

  it("switches both ways, and agents do not run in a terminal project", async () => {
    vi.stubEnv("CLAUDE_CODE", "1");
    await setProjectKind(db, projectId, "terminal");
    expect(await kind()).toBe("terminal");
    await expect(startRun({ db }, { projectId, userId, message: "hi" })).rejects.toThrow(TerminalProjectError);
    await setProjectKind(db, projectId, "plenum");
    expect(await kind()).toBe("plenum");
  });
});
