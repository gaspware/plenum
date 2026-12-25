import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, describe, expect, it } from "vitest";

import type { Db } from "@/db";
import * as schema from "@/db/schema";
import { BudgetError, createRun, reserveCall, saveMemberLimits } from "@/lib/agents/budget";
import { confirmEmail, emailToken } from "@/lib/auth/email-verify";
import { taskSlots } from "@/lib/runs/engine";

import { listServerMembers, parseMemberLimits } from "./members";

let db: Db;

beforeAll(async () => {
  process.env.APP_ENCRYPTION_KEY = "test-key-that-is-at-least-32-characters";
  const instance = drizzle(new PGlite(), { schema, casing: "snake_case" });
  await migrate(instance, { migrationsFolder: "drizzle" });
  db = instance;
});

const member = async (login: string) =>
  (await db.insert(schema.users).values({ login, email: `${login}@example.com` }).returning())[0];

describe("member limits", () => {
  it("stops a model call over the owner's budget and counts task slots", async () => {
    const user = await member("bob");
    const [project] = await db.insert(schema.projects)
      .values({ userId: user.id, repository: "a/b", baseBranch: "main", workingBranch: "w" }).returning();
    const run = await createRun(db, project.id);
    const call = {
      projectId: project.id, runId: run.id, slot: "builder" as const,
      provider: "openai" as const, model: "unpriced", inputTokens: 100, outputTokens: 100,
    };
    expect(await taskSlots(db, user.id)).toBe(Infinity);
    await saveMemberLimits(db, user.id, { monthlyUsd: null, monthlyTokens: 300, maxTasks: 2 });
    expect(await taskSlots(db, user.id)).toBe(2);
    await reserveCall(db, call);
    await expect(reserveCall(db, call)).rejects.toThrow(BudgetError);
    expect((await listServerMembers(db))[0]).toMatchObject({ login: "bob", usedTokens: 200, maxTasks: 2 });
  });

  it("reads blank as no limit and refuses half a task", () => {
    const form = (maxTasks: string) => {
      const data = new FormData();
      data.set("maxTasks", maxTasks);
      return parseMemberLimits(data);
    };
    expect(form("")).toEqual({ monthlyUsd: null, monthlyTokens: null, maxTasks: null });
    expect(form("1.5")).toBeNull();
  });
});

describe("email confirmation", () => {
  it("works only for the account and address the link was made for", async () => {
    const [carol, eve] = [await member("carol"), await member("eve")];
    const token = emailToken(carol.id, carol.email!);
    expect(await confirmEmail(db, eve, token)).toBe(false);
    expect(await confirmEmail(db, carol, emailToken(carol.id, "old@example.com"))).toBe(false);
    expect(await confirmEmail(db, carol, token, Date.now() + 2 * 24 * 60 * 60 * 1000)).toBe(false);
    expect(await confirmEmail(db, carol, token)).toBe(true);
  });
});
