import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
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

import { branchConversation } from "./branch";
import { RunActiveError, startRun, stopRun } from "./engine";
import { subscribe, type Message } from "./events";
import { connectRelay, setRelayModels } from "@/lib/local/relay";

import { appendHistory, COMPACT_AT_CHARS, loadHistory } from "./history";
import { recoverRuns } from "./recover";
import { listQueued } from "./followups";
import { enqueue, sendQueued, startNext } from "./queue";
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
  it("gives a simple task to the cheap model, and the agent's own after repeated failures", async () => {
    await db.update(schema.projects)
      .set({ autoModels: true, cheapModels: [{ provider: "anthropic", model: "claude-haiku-5-5" }] });
    const bad = say("", ["read", { path: "missing.txt" }]);
    const models: string[] = [];
    const fake = script(
      say("", ["delegate", { agent: "builder", task: "change a.txt", difficulty: "simple" }]),
      bad, bad, bad, say("built"), say("Done."),
    );
    const client: ModelClient = (target, key, request) => {
      models.push(target.model);
      return fake.client(target, key, request);
    };
    await (await startRun({ db, sandbox, client }, { ...ids, message: "go" })).done;
    expect(models.filter((m) => m === "claude-haiku-5-5")).toHaveLength(3);
    expect(models.at(-2)).toBe("claude-sonnet-5-6");
    const notices = (await events()).filter((e) => e.type === "notice").map((e) => e.text).join("\n");
    expect(notices).toContain("is a simple task");
    expect(notices).toContain("moves to claude-sonnet-5-6");
  });

  it("saves a note, announces it and gives it to the next run's agents", async () => {
    const first = script(say("", ["remember", { note: "Tests: npm test", kind: "command" }]), say("done"));
    await (await startRun({ db, sandbox, client: first.client }, { ...ids, message: "go" })).done;
    expect((await events()).find((e) => e.type === "memory")).toMatchObject({ text: "Tests: npm test" });
    const next = script(say("done"));
    await (await startRun({ db, sandbox, client: next.client }, { ...ids, message: "again", mode: "plan", workspaceId: null })).done;
    expect(next.requests[0].instructions).toContain("command: Tests: npm test");
    expect(Object.keys(next.requests[0].tools!)).toEqual(["delegate", "save_plan"]);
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

  /** A sandbox whose app is already running and whose browser answers every call. */
  function browsing() {
    sandbox.exec = vi.fn<Workspace["exec"]>(async (_, command) => {
      const reply = {
        ok: true, done: "", screen: "desktop", url: "/", title: "App", text: "[1] button \"Save\"", problems: [],
        ...(command[0] === "node" && { shot: { data: "PIXELS", width: 1024, height: 640 } }),
      };
      const stdout = command[0] === "node" ? JSON.stringify(reply) : "running\nopen\n";
      return { exitCode: 0, stdout: Buffer.from(stdout), stderr: Buffer.alloc(0), truncated: false, timedOut: false };
    });
  }
  const capture = say("", ["browser", { action: "screenshot" }]);

  it("shows a screenshot to the user and, if it can see, to the agent", async () => {
    browsing();
    const fake = script(delegate("builder"), capture, capture, say("ok"), say("Done."));
    await (await startRun({ db, sandbox, client: fake.client }, { ...ids, message: "look" })).done;
    // Only the newest of the two is sent as pixels.
    expect(JSON.stringify(fake.requests[3].messages).match(/PIXELS/g)).toHaveLength(1);
    expect((await events()).filter((e) => e.type === "screenshot")).toHaveLength(2);
  });

  it("gives a model that cannot see the page as text", async () => {
    browsing();
    await saveModelKey(db, ids.userId, "openai", "openai-key");
    await saveAgentSlot(db, ids.projectId, { slot: "builder", name: "Builder", provider: "openai", model: "o3-mini" });
    const fake = script(delegate("builder"), capture, say("ok"), say("Done."));
    await (await startRun({ db, sandbox, client: fake.client }, { ...ids, message: "look" })).done;
    const sent = JSON.stringify(fake.requests[2].messages);
    expect(sent).not.toContain("PIXELS");
    expect(sent).toContain("Save");
  });

  it("opens nothing but the app in the sandbox", async () => {
    browsing();
    const open = say("", ["browser", { action: "open", url: "https://example.com" }]);
    const fake = script(delegate("builder"), open, say("ok"), say("Done."));
    await (await startRun({ db, sandbox, client: fake.client }, { ...ids, message: "look" })).done;
    expect(JSON.stringify(fake.requests[2].messages)).toContain("Only the app in the sandbox");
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

  const PLAN = "## Goal\nGreet differently.\n\n## Steps\n1. Change the greeting.\n2. Check it.";
  const save = (content: string) => say("", ["save_plan", { title: "Greeting", content }]);

  it("changes nothing in plan mode, and saves a plan without code", async () => {
    const fake = script(
      delegate("builder"),
      delegate("scout"), edit, say("read only"),
      delegate("reviewer"), save("## Steps\n1. Run\n```sh\nls\n```"), save(PLAN), say("Planned."),
    );
    const run = await startRun({ db, sandbox, client: fake.client }, { ...ids, message: "plan it", mode: "plan" });
    await run.done;
    expect(files.get("a.txt")).toBe("hello world");
    // Only the file lists for the map and the skills, and the searches for macros and Office Scripts.
    expect(vi.mocked(sandbox.exec).mock.calls.map(([, command]) => command[1])).toEqual(["grep", "grep", "ls-files", "ls-files"]);
    // Builder, the scout's edit, reviewer and the plan with code.
    expect((await events()).filter((e) => e.type === "tool_result" && !e.ok)).toHaveLength(4);
    expect(Object.keys(fake.requests[2].tools!)).toEqual(["list", "read", "search", "git_status", "show", "web_fetch"]);
    expect(await db.select().from(schema.plans)).toMatchObject([{ title: "Greeting", status: "draft", content: PLAN }]);
  });

  it("has a model that answers a plan with code save a plan instead", async () => {
    const fake = script(say("Here:\n```html\n<h1>About</h1>\n```"), save(PLAN), say("Planned."));
    await (await startRun({ db, sandbox, client: fake.client }, { ...ids, message: "about.html", mode: "plan" })).done;
    expect(JSON.stringify(await events())).not.toContain("<h1>");
    expect(await db.select().from(schema.plans)).toHaveLength(1);
  });

  it("saves a plan that a model only wrote as its answer", async () => {
    const fake = script(say("Sure."), say(PLAN));
    await (await startRun({ db, sandbox, client: fake.client }, { ...ids, message: "plan it", mode: "plan" })).done;
    expect(await db.select().from(schema.plans)).toMatchObject([{ title: "Change the greeting.", content: PLAN }]);
  });

  it("says so when a model writes code and never a plan", async () => {
    const code = say("```html\n<h1>About</h1>\n```");
    const fake = script(code, code);
    await (await startRun({ db, sandbox, client: fake.client }, { ...ids, message: "about.html", mode: "plan" })).done;
    expect(await db.select().from(schema.plans)).toHaveLength(0);
    expect((await events()).some((e) => String(e.text).startsWith("No plan was saved"))).toBe(true);
  });

  it("answers a question without offering to save a plan", async () => {
    const fake = script(say("It is a greeting."));
    await (await startRun({ db, sandbox, client: fake.client }, { ...ids, message: "what is it?", mode: "ask" })).done;
    expect(Object.keys(fake.requests[0].tools!)).toEqual(["delegate"]);
  });

  it("ticks a plan's steps as threads finish them, then marks it done", async () => {
    const [plan] = await db.insert(schema.plans).values({ projectId: ids.projectId, title: "Greeting", content: PLAN })
      .returning();
    const step = (n: number) => say("", ["delegate", { agent: "builder", task: `step ${n}`, steps: [n] }]);
    const fake = script(step(1), say("one"), step(2), say("two"), say("Built."));
    await (await startRun({ db, sandbox, client: fake.client }, { ...ids, message: "build", planId: plan.id })).done;
    expect(await db.select().from(schema.plans)).toMatchObject([{ status: "done", doneSteps: [1, 2] }]);
  });

  it("reports a thread back, and keeps its history for a follow-up", async () => {
    const first = script(delegate("scout"), say("Found it."), say("done"));
    await (await startRun({ db, sandbox, client: first.client }, { ...ids, message: "look" })).done;
    expect(JSON.stringify(first.requests[2].messages)).toContain("Report from thread");
    const [thread] = await db.select().from(schema.threads);
    expect((await events()).filter((e) => e.type === "thread").map((e) => e.status)).toEqual(["working", "done"]);
    const follow = say("", ["delegate", { agent: "scout", task: "and then?", thread: thread.id }]);
    const next = script(follow, say("More."), say("done"));
    const { conversationId } = thread;
    await (await startRun({ db, sandbox, client: next.client }, { ...ids, message: "more", conversationId })).done;
    expect(await db.select().from(schema.threads)).toHaveLength(1);
  });

  it("shows agents where the files are, except the reviewer", async () => {
    const exec = sandbox.exec;
    sandbox.exec = async (id, command, options) =>
      command[1] === "ls-files" ? ({ stdout: "src/a.ts\0", stderr: "", exitCode: 0 } as never) : exec(id, command, options);
    const fake = script(delegate("reviewer"), say("fine"), say("done"));
    await (await startRun({ db, sandbox, client: fake.client }, { ...ids, message: "go" })).done;
    expect(fake.requests.map((r) => r.instructions!.includes("> src/ a.ts"))).toEqual([true, false, true]);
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
    await expect(startRun({ db, sandbox }, { ...ids, message: "too", workspaceId: null })).rejects.toThrow(RunActiveError);
    await vi.waitFor(async () => expect((await db.select().from(schema.modelUsage)).length).toBe(1));
    expect(stopRun(ids.projectId)).toBe(true);
    await run.done;
    expect(await status()).toEqual(["stopped"]);
    expect(await events()).toContainEqual(expect.objectContaining({ type: "text", text: "working" }));

    const next = script(say("Back."));
    await (await startRun({ db, sandbox, client: next.client }, { ...ids, message: "again", workspaceId: null })).done;
    expect((await status()).sort()).toEqual(["done", "stopped"]);
  });

  it("stops the sandbox command and keeps files already written", async () => {
    sandbox.exec = (_, command, options) => new Promise((_, reject) => {
      if (command[1] === "ls-files") return reject(new Error("no file list"));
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

describe("messages sent during a run", () => {
  const sent = (extra: Partial<Parameters<typeof enqueue>[2]> = {}) =>
    ({ message: "use tabs", mode: "implement" as const, kind: "steer" as const, images: [], imageIds: [], ...extra });
  const begin = (client: ModelClient) => startRun({ db, sandbox, client }, { ...ids, message: "start" });
  const waiting = async (conversationId: string) => (await listQueued(db, conversationId)).map((q) => [q.text, q.held]);
  const contents = (request: ModelRequest) => JSON.stringify(request.messages);

  /** Calls `during` while the first model call is being answered. */
  function interrupting(during: () => Promise<unknown>, ...steps: ModelResponse[]) {
    const scripted = script(...steps);
    let called = false;
    const client: ModelClient = async (...args) => {
      if (!called) {
        called = true;
        await during();
      }
      return scripted.client(...args);
    };
    return { client, requests: scripted.requests };
  }

  it("reads an instruction at the next step, without starting another run", async () => {
    let conversationId = "";
    const model = interrupting(
      () => enqueue({ db, sandbox }, ids.projectId, sent({ conversationId })),
      say("", ["delegate", { agent: "scout", task: "look" }]), say("scouted"), say("done"),
    );
    const run = await begin(model.client);
    conversationId = run.conversationId;
    await run.done;

    // The instruction is for the orchestrator; a helper keeps to the task it was given.
    expect(contents(model.requests[0])).not.toContain("use tabs");
    expect(contents(model.requests[1])).not.toContain("use tabs");
    expect(contents(model.requests[2])).toContain("use tabs");
    expect(JSON.stringify(await loadHistory(db, conversationId))).toContain("use tabs");
    expect((await events()).filter((e) => e.steered)).toHaveLength(1);
    expect(await status()).toEqual(["done"]);
    expect(await waiting(conversationId)).toEqual([]);
  });

  it("keeps going when an instruction arrives during the final answer", async () => {
    const model = interrupting(async () => {
      const [{ id }] = await db.select().from(schema.conversations);
      await enqueue({ db, sandbox }, ids.projectId, sent({ conversationId: id }));
    }, say("finished"), say("now with tabs"));
    await (await begin(model.client)).done;
    expect(model.requests).toHaveLength(2);
    expect(contents(model.requests[1])).toContain("use tabs");
  });

  it("starts a queued message after the run, in order", async () => {
    let conversationId = "";
    const model = interrupting(
      () => enqueue({ db, sandbox }, ids.projectId, sent({ conversationId, kind: "next" })),
      say("first"), say("second"),
    );
    const run = await begin(model.client);
    conversationId = run.conversationId;
    await run.done;
    expect(model.requests).toHaveLength(1);
    expect(await waiting(conversationId)).toEqual([["use tabs", false]]);

    await startNext(ids.projectId, { db, sandbox, client: model.client });
    await vi.waitFor(async () => expect(await status()).toEqual(["done", "done"]));
    expect(contents(model.requests[1])).toContain("use tabs");
    expect(await waiting(conversationId)).toEqual([]);
  });

  it("holds waiting messages after Stop until the user sends one", async () => {
    const run = await begin(hang);
    const { conversationId } = run;
    await enqueue({ db, sandbox }, ids.projectId, sent({ conversationId, kind: "next" }));
    stopRun(ids.projectId);
    await run.done;
    expect(await waiting(conversationId)).toEqual([["use tabs", true]]);
    expect(await startNext(ids.projectId, { db, sandbox })).toBeNull();

    const [{ id }] = await listQueued(db, conversationId);
    const model = script(say("ok"));
    expect(await sendQueued({ db, sandbox, client: model.client }, ids.projectId, id)).toBe(true);
    await vi.waitFor(async () => expect((await status()).sort()).toEqual(["done", "stopped"]));
    expect(await sendQueued({ db, sandbox }, ids.projectId, id)).toBe(false);
  });

  it("starts at once when the project is free", async () => {
    const model = script(say("ok"));
    const conversationId = await enqueue({ db, sandbox, client: model.client }, ids.projectId, sent());
    await vi.waitFor(async () => expect(await status()).toEqual(["done"]));
    expect(await waiting(conversationId)).toEqual([]);
  });

  it("keeps a command sent during a run for a run of its own", async () => {
    let conversationId = "";
    const model = interrupting(
      () => enqueue({ db, sandbox }, ids.projectId, sent({ conversationId, mode: "ask" as "implement" })),
      say("finished"),
    );
    const run = await begin(model.client);
    conversationId = run.conversationId;
    await run.done;
    expect(model.requests).toHaveLength(1);
  });

  it("does not steer another conversation's run", async () => {
    const run = await begin(hang);
    // Both in the project's first checkout, so the second has to wait.
    const [shared] = await db.insert(schema.conversations).values({ projectId: ids.projectId, title: "t" }).returning();
    const other = await enqueue({ db, sandbox }, ids.projectId, { ...sent(), conversationId: shared.id });
    expect(other).not.toBe(run.conversationId);
    expect((await listQueued(db, other))[0].kind).toBe("next");
    stopRun(ids.projectId);
    await run.done;
  });
});

describe("a local model", () => {
  const slot = { slot: "orchestrator" as const, name: "Orchestrator", provider: "ollama" as const, model: "qwen" };

  it("pauses the run until a page offers it", async () => {
    await saveAgentSlot(db, ids.projectId, slot);
    const client = vi.fn<ModelClient>(async () => say("Done."));
    const { done } = await startRun({ db, sandbox, client }, { ...ids, message: "Hi" });
    await vi.waitFor(async () => expect((await db.select().from(schema.runEvents)).some((e) => e.type === "notice")).toBe(true));
    expect(client).not.toHaveBeenCalled();
    const relay = connectRelay(ids.userId, () => {});
    setRelayModels(ids.userId, relay.id, { ollama: ["qwen"] });
    await done;
    expect(client).toHaveBeenCalledOnce();
    relay.close();
  });

  it("fails an unattended run instead", async () => {
    await saveAgentSlot(db, ids.projectId, slot);
    const { done } = await startRun({ db, sandbox, client: vi.fn(), unattended: true }, { ...ids, message: "Hi" });
    await done;
    const [run] = await db.select().from(schema.runs);
    expect(run.status).toBe("failed");
  });
});

describe("custom agents and branches", () => {
  it("delegates to the user's own agent, with only its tools", async () => {
    await db.insert(schema.customAgents).values({
      userId: ids.userId, name: "docs", description: "Writes docs", instructions: "Write docs.", tools: ["read"],
    });
    const { client, requests } = script(
      say("", ["delegate", { agent: "docs", task: "change a.txt" }]), edit, say("done"), say("ok"),
    );
    await (await startRun({ db, sandbox, client }, { ...ids, message: "go" })).done;
    expect(Object.keys(requests[1].tools!)).toEqual(["read"]);
    expect(files.get("a.txt")).toBe("hello world");
    expect((await db.select().from(schema.threads))[0]).toMatchObject({ slot: "scout", agent: "docs" });
  });

  it("branches before a message and keeps the original", async () => {
    const { client } = script(say("one"), say("two"));
    const first = await startRun({ db, sandbox, client }, { ...ids, message: "first" });
    await first.done;
    await (await startRun({ db, sandbox, client }, { ...ids, conversationId: first.conversationId, message: "second" })).done;
    const before = await db.select().from(schema.runEvents);
    const second = before.find((e) => (e.payload as { text?: string }).text === "second")!;
    const [project] = await db.select().from(schema.projects);
    const branch = await branchConversation(
      db, sandbox, project, first.conversationId, second.id, { clone: vi.fn(), github: {} as never, app: {} as never },
    );
    expect(branch.draft).toBe("second");
    const history = JSON.stringify(await loadHistory(db, branch.conversationId));
    expect(history).toContain("first");
    expect(history).not.toContain("second");
    expect(await db.$count(schema.runEvents, eq(schema.runEvents.conversationId, first.conversationId)))
      .toBe(before.length);
  });

  it("restarts from a step, with the history up to its end", async () => {
    const { client } = script(say("", ["delegate", { agent: "builder", task: "change a.txt" }]), edit, say("done"), say("after"));
    const first = await startRun({ db, sandbox, client }, { ...ids, message: "go" });
    await first.done;
    const events = await db.select().from(schema.runEvents).orderBy(schema.runEvents.id);
    const step = events.find((e) => e.type === "tool")!;
    const [project] = await db.select().from(schema.projects);
    const branch = await branchConversation(
      db, sandbox, project, first.conversationId, step.id,
      { clone: vi.fn(), github: {} as never, app: {} as never }, true,
    );
    const history = JSON.stringify(await loadHistory(db, branch.conversationId));
    expect(history).toContain("delegate");
    expect(history).not.toContain("after");
    expect(branch.draft).toBe("");
  });
});
