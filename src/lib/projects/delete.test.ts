import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Db } from "@/db";
import * as schema from "@/db/schema";
import { listAudit } from "@/lib/audit";
import type { ModelClient } from "@/lib/agents/client";
import { saveModelKey } from "@/lib/agents/keys";
import { exportMarkdown, listConversations } from "@/lib/runs/conversations";
import { startRun } from "@/lib/runs/engine";
import type { Workspace } from "@/lib/runs/tools";

import { deleteProject } from "./delete";

let db: Db;
let project: typeof schema.projects.$inferSelect;

beforeAll(async () => {
  process.env.APP_ENCRYPTION_KEY = "test-key-that-is-at-least-32-characters";
  const instance = drizzle(new PGlite(), { schema, casing: "snake_case" });
  await migrate(instance, { migrationsFolder: "drizzle" });
  db = instance;
});

beforeEach(async () => {
  await db.delete(schema.users);
  const [user] = await db.insert(schema.users).values({ githubId: 1, login: "ada" }).returning();
  [project] = await db.insert(schema.projects)
    .values({ userId: user.id, repository: "a/b", baseBranch: "main", workingBranch: "plenum/x" }).returning();
  await saveModelKey(db, user.id, "anthropic", "anthropic-key");
});

const sandbox = {
  ensure: async () => {},
  readFile: async () => Buffer.from(""),
} as unknown as Workspace;

const answer: ModelClient = async () => ({
  text: "Done.", toolCalls: [], messages: [{ role: "assistant", content: "Done." }],
  usage: { inputTokens: 1, outputTokens: 1 },
});

const start = (message: string, client = answer, conversationId?: string) =>
  startRun({ db, sandbox, client }, { projectId: project.id, userId: project.userId, message, conversationId });

describe("conversations and deletion", () => {
  it("keeps conversations apart and exports one", async () => {
    const first = await start("first task");
    await first.done;
    await (await start("second task")).done;
    await (await start("more", answer, first.conversationId)).done;
    const list = await listConversations(db, project.id);
    expect(list.map((c) => c.title)).toEqual(["second task", "first task"]);
    const markdown = await exportMarkdown(db, list[1]);
    expect(markdown).toContain("# first task\n\n## You\n\nfirst task");
    expect(markdown).toContain("Done.");
    expect(markdown).not.toContain("second task");
  });

  it("stops the run, removes the sandbox and data, and keeps the audit trail", async () => {
    const hang: ModelClient = (_t, _k, { abortSignal }) => new Promise((_, reject) => {
      abortSignal!.addEventListener("abort", () => reject(abortSignal!.reason));
    });
    const run = await start("go", hang);
    await vi.waitFor(async () => expect(await db.select().from(schema.modelUsage)).toHaveLength(1));
    const remove = vi.fn(async () => {
      expect((await db.select().from(schema.runs))[0].status).toBe("stopped");
      await expect(start("late")).rejects.toThrow("already active");
    });
    await deleteProject(db, project.id, { remove });
    await run.done;
    expect(remove).toHaveBeenCalledWith(project.id);
    for (const table of [schema.projects, schema.conversations, schema.runEvents, schema.runs]) {
      expect(await db.select().from(table)).toEqual([]);
    }
    // Usage stays, so that deleting a project does not free up the monthly cap.
    expect(await db.select().from(schema.modelUsage)).toHaveLength(1);
    expect(await listAudit(db, project.userId)).toEqual([
      expect.objectContaining({ type: "run", repository: "a/b", projectId: project.id }),
    ]);
  });

  it("keeps the project when the sandbox cannot be removed", async () => {
    const remove = vi.fn(async () => { throw new Error("no docker"); });
    await expect(deleteProject(db, project.id, { remove })).rejects.toThrow("no docker");
    expect(await db.select().from(schema.projects)).toHaveLength(1);
    await (await start("still works")).done;
  });
});
