import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, describe, expect, it } from "vitest";

import type { Db } from "@/db";
import * as schema from "@/db/schema";
import type { ModelClient } from "@/lib/agents/client";
import { saveModelKey } from "@/lib/agents/keys";

import { answerRule, suggestRule, waitingRule } from ".";

let db: Db;
let projectId: string;

beforeAll(async () => {
  process.env.APP_ENCRYPTION_KEY = "test-key-that-is-at-least-32-characters";
  const instance = drizzle(new PGlite(), { schema, casing: "snake_case" });
  await migrate(instance, { migrationsFolder: "drizzle" });
  db = instance;
  const [user] = await db.insert(schema.users).values({ githubId: 1, login: "ada" }).returning();
  const [project] = await db.insert(schema.projects)
    .values({ userId: user.id, repository: "a/b", baseBranch: "main", workingBranch: "plenum/x" }).returning();
  projectId = project.id;
  await saveModelKey(db, user.id, "anthropic", "anthropic-key");
});

const answers = (text: string): ModelClient => async () => ({
  text, toolCalls: [], messages: [{ role: "assistant", content: text }], usage: { inputTokens: 1, outputTokens: 1 },
}) as unknown as Awaited<ReturnType<ModelClient>>;

const finding = { kind: "dismiss" as const, finding: "Add a docstring" };

describe("learned rules", () => {
  it("drafts a rule, adds it only when accepted, and does not offer a dismissed one again", async () => {
    expect(await suggestRule(db, projectId, finding, answers("NONE"))).toBeNull();
    await suggestRule(db, projectId, finding, answers("Do not ask for docstrings."));
    const first = (await waitingRule(db, projectId))!;
    await answerRule(db, projectId, first.id, null);
    expect(await suggestRule(db, projectId, finding, answers("Do not ask for docstrings."))).toBeNull();

    await suggestRule(db, projectId, finding, answers("Keep diffs small."));
    const second = (await waitingRule(db, projectId))!;
    const [before] = await db.select().from(schema.projects).where(eq(schema.projects.id, projectId));
    expect(before.instructions.project).toBeUndefined();
    await answerRule(db, projectId, second.id, "Keep every diff small.");
    const [after] = await db.select().from(schema.projects).where(eq(schema.projects.id, projectId));
    expect(after.instructions.project?.custom).toBe("- Keep every diff small.");
    expect(await waitingRule(db, projectId)).toBeNull();
  });

  it("drafts nothing when no agent's work was discarded", async () => {
    expect(await suggestRule(db, projectId, { kind: "discard", runIds: [], diff: "x" }, answers("A rule."))).toBeNull();
  });
});
