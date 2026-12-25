import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { describe, expect, it } from "vitest";

import * as schema from "@/db/schema";
import { listAudit } from "@/lib/audit";
import { startRun, StoppedError } from "@/lib/runs/engine";
import { stuckDetector } from "@/lib/runs/stuck";

import { emergencyStop, resume } from ".";
import { isStopped } from "./state";

describe("stuck detection", () => {
  it("fires on the fourth identical call, not sooner", () => {
    const repeats = stuckDetector();
    const call = () => repeats("shell", { command: "npm test" }, false, "1 failed");
    expect([call(), call(), call(), call()]).toEqual([false, false, false, true]);
  });

  it("starts over after a change it has not seen", () => {
    const repeats = stuckDetector();
    for (let i = 0; i < 6; i++) {
      expect(repeats("write", { path: "a", content: String(i) }, true, "Saved")).toBe(false);
      expect(repeats("shell", { command: "git status" }, true, "M a")).toBe(false);
    }
  });

  it("still catches two edits undoing each other", () => {
    const repeats = stuckDetector();
    const fired = Array.from({ length: 8 }, (_, i) => repeats("write", { content: i % 2 }, true, "Saved"));
    expect(fired).toContain(true);
  });
});

it("stops the whole server for its owner, and only their own projects for a member", async () => {
  const db = drizzle(new PGlite(), { schema, casing: "snake_case" });
  await migrate(db, { migrationsFolder: "drizzle" });
  const [owner] = await db.insert(schema.users).values({ login: "a", role: "owner" }).returning();
  const [member] = await db.insert(schema.users).values({ login: "b" }).returning();
  const [project] = await db.insert(schema.projects)
    .values({ userId: member.id, repository: "a/b", baseBranch: "main", workingBranch: "work" }).returning();
  await db.insert(schema.testLinks).values({
    projectId: project.id, workspace: project.id, tokenHash: "t", passwordHash: "p", expiresAt: new Date(Date.now() + 60_000),
  });
  const halted: string[] = [];
  const sandbox = { halt: async (id: string) => void halted.push(id) };

  await emergencyStop(db, member, sandbox);
  expect([await isStopped(db, member.id), await isStopped(db, owner.id)]).toEqual([true, false]);
  await resume(db, member);

  expect(await emergencyStop(db, owner, sandbox)).toMatchObject({ runs: 0, links: 0 });
  expect(await isStopped(db, member.id)).toBe(true);
  expect(halted).toContain(project.id);
  expect(await db.$count(schema.testLinks)).toBe(0);
  await expect(startRun({ db }, { projectId: project.id, userId: member.id, message: "hi" })).rejects.toThrow(StoppedError);
  await resume(db, owner);
  expect(await isStopped(db, member.id)).toBe(false);
  expect((await listAudit(db, owner.id, { type: "stop" })).map((e) => e.actor)).toEqual(["a", "a"]);
});
