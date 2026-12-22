import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Db } from "@/db";
import * as schema from "@/db/schema";
import { DEFAULT_LIMITS, saveLimits } from "@/lib/agents/budget";
import type { ModelClient, ModelRequest, ModelResponse } from "@/lib/agents/client";
import { MAX_REPO_FILE_CHARS } from "@/lib/agents/instructions";
import { saveModelKey } from "@/lib/agents/keys";
import { saveAgentSlot } from "@/lib/agents/slots";

import { RunActiveError, startRun, stopRun } from "./engine";
import { subscribe, type Message } from "./events";
import { appendHistory, COMPACT_AT_CHARS, loadHistory } from "./history";
import { recoverRuns } from "./recover";
import type { Workspace } from "./tools";

let db: Db;
let ids: { projectId: string; userId: string };
let files: Map<string, string>;
let sandbox: Workspace;

beforeAll(async () => {
  process.env.APP_ENCRYPTION_KEY = "test-key-that-is-at-least-32-characters";
  for (const name of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "OPENROUTER_API_KEY"]) delete process.env[name];
  const instance = drizzle(new PGlite(), { schema, casing: "snake_case" });
  await migrate(instance, { migrationsFolder: "drizzle" });
  db = instance;
});

beforeEach(async () => {
  await db.delete(schema.users);
  const [user] = await db.insert(schema.users).values({ githubId: 1, login: "ada" }).returning();
  const [project] = await db.insert(schema.projects)
    .values({ userId: user.id, repository: "a/b", baseBranch: "main", workingBranch: "plenum/x" }).returning();
  await saveModelKey(db, user.id, "anthropic", "anthropic-key");
  ids = { projectId: project.id, userId: user.id };
  files = new Map([["a.txt", "hello world"]]);
  sandbox = {
    ensure: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
    exec: vi.fn<Workspace["exec"]>(async () => ({
      exitCode: 0, stdout: Buffer.from("ok"), stderr: Buffer.alloc(0), truncated: false, timedOut: false,
    })),
    readFile: async (_, file) => Buffer.from(files.get(file)!),
    writeFile: async (_, file, content) => void files.set(file, content.toString()),
  };
});

const say = (text: string, ...calls: [string, object][]): ModelResponse => {
  const toolCalls = calls.map(([toolName, input], i) => ({ toolCallId: `${toolName}${i}`, toolName, input }));
  const content = [{ type: "text" as const, text }, ...toolCalls.map((c) => ({ type: "tool-call" as const, ...c }))];
  return { text, toolCalls, messages: [{ role: "assistant", content }], usage: { inputTokens: 1, outputTokens: 1 } };
};

/** A fake provider that answers from a script, in order. */
function script(...steps: ModelResponse[]) {
  const requests: ModelRequest[] = [];
  const client: ModelClient = async (_target, _key, request) => {
    requests.push(request);
    const step = steps.shift()!;
    request.onText?.(step.text);
    return step;
  };
  return { client, requests };
}

const events = async () => (await db.select().from(schema.runEvents).orderBy(schema.runEvents.id))
  .filter((e) => e.type !== "history")
  .map((e) => ({ type: e.type, ...(e.payload as Record<string, unknown>) }) as Record<string, unknown>);

const status = async () => (await db.select().from(schema.runs)).map((r) => r.status);

const delegate = (agent: string) => say("", ["delegate", { agent, task: "change a.txt" }]);
const edit = say("", ["edit", { path: "a.txt", old: "hello", new: "goodbye" }]);

/** Never answers until the run is stopped. */
const hang: ModelClient = (_target, _key, { abortSignal, onText }) => new Promise((_, reject) => {
  onText?.("working");
  abortSignal!.addEventListener("abort", () => reject(abortSignal!.reason));
});

describe("runs", () => {
  it("saves a note, announces it and gives it to the next run's agents", async () => {
    const first = script(say("", ["remember", { note: "Tests: npm test", kind: "command" }]), say("done"));
    await (await startRun({ db, sandbox, client: first.client }, { ...ids, message: "go" })).done;
    expect((await events()).find((e) => e.type === "memory")).toMatchObject({ text: "Tests: npm test" });
    const next = script(say("done"));
    await (await startRun({ db, sandbox, client: next.client }, { ...ids, message: "again", mode: "plan" })).done;
    expect(next.requests[0].instructions).toContain("command: Tests: npm test");
    expect(Object.keys(next.requests[0].tools!)).toEqual(["delegate"]);
  });

  const shot = { name: "shot.png", mediaType: "image/png" as const, data: "PIXELS", width: 750, height: 100 };

  it("points the agent at mentioned files by path, not by content", async () => {
    sandbox.exec = async () => ({
      exitCode: 0, stdout: Buffer.from("H a.txt\0"), stderr: Buffer.alloc(0), truncated: false, timedOut: false,
    });
    const fake = script(say("Ok."));
    await (await startRun({ db, sandbox, client: fake.client }, { ...ids, message: "fix @a.txt, not @ada" })).done;
    const sent = JSON.stringify(fake.requests[0].messages);
    expect(sent).toContain("without searching for them:\\na.txt");
    expect(sent).not.toContain("hello world");
    expect((await events())[0].text).toBe("fix @a.txt, not @ada");
  });

  it("sends an image during its own run only, and to a sub-agent when asked", async () => {
    const look = say("", ["delegate", { agent: "builder", task: "match it", images: true }]);
    const fake = script(look, say("built"), say("Done."), say("Again."), say("Shown."));
    const run = await startRun({ db, sandbox, client: fake.client }, { ...ids, message: "like this", images: [shot] });
    await run.done;
    for (const request of fake.requests) expect(JSON.stringify(request.messages)).toContain("PIXELS");
    expect(JSON.stringify(await loadHistory(db, run.conversationId))).not.toContain("PIXELS");

    const [{ id }] = await db.select().from(schema.messageImages);
    const next = { ...ids, conversationId: run.conversationId };
    await (await startRun({ db, sandbox, client: fake.client }, { ...next, message: "and now?" })).done;
    expect(JSON.stringify(fake.requests[3].messages)).not.toContain("PIXELS");
    await (await startRun({ db, sandbox, client: fake.client }, { ...next, message: "do it", imageIds: [id] })).done;
    expect(JSON.stringify(fake.requests[4].messages)).toContain("PIXELS");
  });

  it("keeps pixels from a model that cannot see", async () => {
    await saveModelKey(db, ids.userId, "openai", "openai-key");
    await saveAgentSlot(db, ids.projectId, { slot: "orchestrator", name: "Lead", provider: "openai", model: "o3-mini" });
    const fake = script(say("No."));
    await (await startRun({ db, sandbox, client: fake.client }, { ...ids, message: "see", images: [shot] })).done;
    expect(JSON.stringify(fake.requests[0].messages)).not.toContain("PIXELS");
  });

  it("delegates, edits a file and stores the conversation", async () => {
    const fake = script(delegate("builder"), edit, say("edited"), say("Done."), say("Still done."));
    const run = await startRun({ db, sandbox, client: fake.client }, { ...ids, message: "edit it" });
    await run.done;
    expect(files.get("a.txt")).toBe("goodbye world");
    expect(await status()).toEqual(["done"]);
    expect(await events()).toContainEqual(expect.objectContaining({
      type: "text", agent: "Builder", model: "anthropic/claude-sonnet-5-6", text: "edited",
    }));
    // The sub-agent sees only its task; the orchestrator gets its summary.
    expect(fake.requests[1].messages).toHaveLength(1);
    expect(JSON.stringify(fake.requests[3].messages)).toContain("edited");

    const again = await startRun(
      { db, sandbox, client: fake.client },
      { ...ids, conversationId: run.conversationId, message: "and now?" },
    );
    await again.done;
    expect(JSON.stringify(fake.requests[4].messages)).toContain("edit it");

    const seen: Message[] = [];
    (await subscribe(db, run.conversationId, 0, (m) => seen.push(m)))();
    expect(seen.filter((m) => "event" in m && m.event.type === "user")).toHaveLength(2);
    expect(JSON.stringify(seen)).not.toContain('"history"');
  });

  it("gives the reviewer the project's test command", async () => {
    await db.update(schema.projects).set({ testCommand: "make check" });
    const fake = script(delegate("reviewer"), say("passed"), say("Done."));
    await (await startRun({ db, sandbox, client: fake.client }, { ...ids, message: "review" })).done;
    expect(fake.requests[1].instructions).toContain("make check");
    expect(fake.requests[0].instructions).not.toContain("make check");
  });

  it("refuses a tool the agent does not have", async () => {
    const fake = script(delegate("scout"), edit, say("could not"), say("Done."));
    await (await startRun({ db, sandbox, client: fake.client }, { ...ids, message: "look" })).done;
    expect(files.get("a.txt")).toBe("hello world");
    expect(await events()).toContainEqual(expect.objectContaining({ type: "tool_result", ok: false }));
  });

  it("refuses writes and tests in plan mode", async () => {
    const fake = script(
      delegate("builder"),
      delegate("scout"), edit, say("read only"),
      delegate("reviewer"), say("", ["shell", { command: "npm test" }]), say("no tests"),
      say("1. Change a.txt."),
    );
    const run = await startRun({ db, sandbox, client: fake.client }, { ...ids, message: "plan it", mode: "plan" });
    await run.done;
    expect(files.get("a.txt")).toBe("hello world");
    expect(sandbox.exec).not.toHaveBeenCalled();
    expect((await events()).filter((e) => e.type === "tool_result" && !e.ok)).toHaveLength(3);
    expect(Object.keys(fake.requests[2].tools!)).toEqual(["list", "read", "search", "git_status"]);
    expect(await events()).toContainEqual(expect.objectContaining({ type: "plan", content: "1. Change a.txt." }));
  });

  it("puts the sets, the repository file and custom text in order", async () => {
    files.set("CLAUDE.md", "not this one");
    files.set("AGENTS.md", `Use tabs.\n${"x".repeat(MAX_REPO_FILE_CHARS)}END`);
    await db.update(schema.projects).set({
      instructions: {
        project: { disabled: ["lean-replies"], custom: "PROJECT RULE" },
        orchestrator: { disabled: ["stop-when-done"], custom: "AGENT RULE" },
      },
    });
    const fake = script(say("Done."));
    await (await startRun({ db, sandbox, client: fake.client }, { ...ids, message: "go" })).done;
    const prompt = fake.requests[0].instructions!;
    expect(prompt).not.toMatch(/Lean replies|Stop when done|not this one|END/);
    const order = ["You lead", "Targeted reads", "> Use tabs.", "left out", "PROJECT RULE", "AGENT RULE"]
      .map((part) => prompt.indexOf(part));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("allows one active run, stops it, and starts again", async () => {
    const run = await startRun({ db, sandbox, client: hang }, { ...ids, message: "go" });
    await expect(startRun({ db, sandbox }, { ...ids, message: "too" })).rejects.toThrow(RunActiveError);
    await vi.waitFor(async () => expect((await db.select().from(schema.modelUsage)).length).toBe(1));
    expect(stopRun(ids.projectId)).toBe(true);
    await run.done;
    expect(await status()).toEqual(["stopped"]);
    expect(await events()).toContainEqual(expect.objectContaining({ type: "text", text: "working" }));

    const next = script(say("Back."));
    await (await startRun({ db, sandbox, client: next.client }, { ...ids, message: "again" })).done;
    expect((await status()).sort()).toEqual(["done", "stopped"]);
  });

  it("stops the sandbox command and keeps files already written", async () => {
    sandbox.exec = (_, __, options) => new Promise((_, reject) => {
      options!.signal!.addEventListener("abort", () => reject(options!.signal!.reason));
      stopRun(ids.projectId);
    });
    const fake = script(delegate("builder"), edit, say("", ["shell", { command: "sleep 100" }]));
    await (await startRun({ db, sandbox, client: fake.client }, { ...ids, message: "go" })).done;
    expect(files.get("a.txt")).toBe("goodbye world");
    expect(await status()).toEqual(["stopped"]);
  });

  it("marks runs interrupted by a restart", async () => {
    const [conversation] = await db.insert(schema.conversations)
      .values({ projectId: ids.projectId, title: "t" }).returning();
    await db.insert(schema.runs)
      .values({ projectId: ids.projectId, conversationId: conversation.id, status: "running" });
    await recoverRuns(db, sandbox);
    expect(await status()).toEqual(["stopped"]);
    expect(sandbox.stop).toHaveBeenCalledWith(ids.projectId);
    expect((await events())[0].text).toContain("interrupted");
  });

  it("stops at a budget and names it", async () => {
    await saveLimits(db, ids.projectId, { ...DEFAULT_LIMITS, maxSubagentCalls: 0 });
    const fake = script(delegate("scout"));
    await (await startRun({ db, sandbox, client: fake.client }, { ...ids, message: "go" })).done;
    expect(await status()).toEqual(["failed"]);
    expect(JSON.stringify(await events())).toContain("sub-agent call limit");
  });

  it("reports a sub-agent's missing key and carries on", async () => {
    await saveAgentSlot(db, ids.projectId, { slot: "scout", name: "Finder", provider: "openai", model: "m" });
    const fake = script(delegate("scout"), say("Done without it."));
    await (await startRun({ db, sandbox, client: fake.client }, { ...ids, message: "go" })).done;
    expect(await status()).toEqual(["done"]);
    expect(JSON.stringify(await events())).toContain("Finder has no API key for openai");
  });

  it("compacts a long conversation before the next turn", async () => {
    const [conversation] = await db.insert(schema.conversations)
      .values({ projectId: ids.projectId, title: "t" }).returning();
    await appendHistory(db, conversation.id, [{ role: "user", content: "x".repeat(COMPACT_AT_CHARS) }]);
    const fake = script(say("short summary"), say("Done."));
    const run = await startRun(
      { db, sandbox, client: fake.client },
      { ...ids, conversationId: conversation.id, message: "next" },
    );
    await run.done;
    const history = await loadHistory(db, conversation.id);
    expect(history[0].content).toContain("short summary");
    expect(JSON.stringify(history).length).toBeLessThan(1000);
  });
});
