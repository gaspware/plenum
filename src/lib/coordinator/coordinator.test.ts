import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { deflateRawSync } from "node:zlib";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { Db } from "@/db";
import * as schema from "@/db/schema";
import { saveInstructions, saveShared } from "@/lib/account-rules";
import type { ModelClient, ModelResponse } from "@/lib/agents/client";
import { saveModelKey } from "@/lib/agents/keys";
import { importClaudeProject, readDocument } from "@/lib/claude-project";
import { projectEnv, saveVariables } from "@/lib/variables";

import { getChat, MAX_TASKS_PER_MESSAGE, sendMessage } from "./index";

let db: Db;
let userId: string;
let project: typeof schema.projects.$inferSelect;

beforeAll(async () => {
  process.env.APP_ENCRYPTION_KEY = "0".repeat(64);
  const local = drizzle(new PGlite(), { schema, casing: "snake_case" });
  await migrate(local, { migrationsFolder: "drizzle" });
  db = local as unknown as Db;
});

beforeEach(async () => {
  await db.delete(schema.users);
  [{ id: userId }] = await db.insert(schema.users).values({ login: "ada", role: "owner" }).returning();
  [project] = await db.insert(schema.projects)
    .values({ userId, repository: "ada/app", baseBranch: "main", workingBranch: "work" }).returning();
  await saveModelKey(db, userId, "anthropic", "sk-test");
});

/** A stored ZIP with one deflated entry per file. */
function zip(files: Record<string, string>) {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(text));
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(Buffer.byteLength(text), 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    locals.push(local, Buffer.from(name), data);
    central.push(entry, Buffer.from(name));
    offset += 30 + name.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...central, end]);
}

describe("Claude project import", () => {
  it("takes text files from a ZIP and leaves out secrets and unsafe names", async () => {
    const data = zip({ "instructions.md": "Be brief.", "memory/a.md": "Uses PHP.", ".env": "A=1", "../x.md": "no" });
    const result = await importClaudeProject(db, project.id, [{ name: "claude-project.zip", data }]);
    expect(result).toMatchObject({ added: ["instructions.md", "memory/a.md"], instructions: "Be brief." });
    expect(result.left).toEqual([".env", "../x.md"]);
    expect(await readDocument(db, project.id, { name: "memory/a.md" })).toContain("Uses PHP.");
  });

  it("takes the named project from an account export", async () => {
    const data = Buffer.from(JSON.stringify([
      { name: "One", prompt_template: "First", docs: [] },
      { name: "Two", prompt_template: "Second", docs: [{ filename: "notes.txt", content: "hi" }] },
    ]));
    const upload = [{ name: "projects.json", data }];
    await expect(importClaudeProject(db, project.id, upload)).rejects.toThrow("One, Two");
    expect(await importClaudeProject(db, project.id, upload, "two"))
      .toMatchObject({ added: ["instructions.md", "files/notes.txt"], instructions: "Second" });
  });
});

describe("shared variables", () => {
  it("reach every project, unless a secret would reach someone who can edit it", async () => {
    await saveShared(db, userId, { name: "REGION", value: "eu", secret: false });
    await saveShared(db, userId, { name: "TOKEN", value: "shared-token-value", secret: true });
    await saveVariables(db, project.id, [{ name: "REGION", value: "us", secret: false }]);
    expect((await projectEnv(db, project.id)).env).toEqual(["REGION=us", "TOKEN=shared-token-value"]);
    const [other] = await db.insert(schema.users).values({ login: "bo" }).returning();
    await db.insert(schema.projectMembers).values({ projectId: project.id, userId: other.id, role: "editor" });
    expect((await projectEnv(db, project.id)).env).toEqual(["REGION=us"]);
  });
});

describe("coordinator", () => {
  const usage = { inputTokens: 10, outputTokens: 5 };

  it("starts at most a few tasks per message and reports them without calling a model", async () => {
    await saveInstructions(db, userId, "Write tests.");
    let calls = 0;
    let seen = "";
    const client: ModelClient = async (_target, _key, request) => {
      seen = request.instructions ?? "";
      const toolCalls = calls++ ? [] : Array.from({ length: MAX_TASKS_PER_MESSAGE + 1 }, (_, i) => (
        { toolCallId: `c${i}`, toolName: "start_task", input: { task: `Task ${i}` } }));
      return {
        text: toolCalls.length ? "" : "Started.", toolCalls, usage,
        messages: [{ role: "assistant", content: toolCalls.length
          ? toolCalls.map((c) => ({ type: "tool-call" as const, ...c })) : "Started." }],
      } as unknown as ModelResponse;
    };
    expect(await sendMessage(db, project, "do it", { openPullRequest: false, client })).toBe("Started.");
    expect(seen).toContain("Write tests.");
    const tasks = await db.select().from(schema.boardTasks);
    expect(tasks).toHaveLength(MAX_TASKS_PER_MESSAGE);
    expect(tasks.every((t) => t.coordinator && !t.openPullRequest)).toBe(true);

    await db.update(schema.boardTasks).set({ status: "unchanged" }).where(eq(schema.boardTasks.id, tasks[0].id));
    await getChat(db, project.id);
    const { messages } = await getChat(db, project.id);
    expect(messages.filter((m) => m.role === "report")).toHaveLength(1);
    expect(calls).toBe(2);
  });
});
