/** Starts and stops runs. A project has at most one active run; the database enforces it. */
import { and, desc, eq } from "drizzle-orm";

import type { Db } from "@/db";
import { conversations, projects, runs } from "@/db/schema";
import { BudgetError } from "@/lib/agents/budget";
import { MissingKeyError, ProviderError } from "@/lib/agents/call";
import type { ModelClient } from "@/lib/agents/client";
import { MAX_REPO_FILE_CHARS, type RepoFile } from "@/lib/agents/instructions";
import { redact } from "@/lib/agents/redact";
import { Sandboxes } from "@/sandbox";

import { runAgent, type RunContext } from "./agent";
import { emit } from "./events";
import { appendHistory, compactHistory, loadHistory } from "./history";
import type { Mode, Workspace } from "./tools";

export type RunDeps = { db: Db; sandbox?: Workspace; client?: ModelClient };

export class RunActiveError extends Error {
  constructor() {
    super("A run is already active for this project.");
    this.name = "RunActiveError";
  }
}

const shared = globalThis as { plenumRuns?: Map<string, AbortController> };
/** Abort controllers of this process's runs, by project. */
const active = (shared.plenumRuns ??= new Map());

export async function findConversation(db: Db, projectId: string, id?: string) {
  if (id && !/^[0-9a-f-]{36}$/i.test(id)) return undefined;
  const [row] = await db.select().from(conversations)
    .where(and(eq(conversations.projectId, projectId), id ? eq(conversations.id, id) : undefined))
    .orderBy(desc(conversations.createdAt)).limit(1);
  return row;
}

/** Stores the message and runs the agents in the background. `done` settles when the run ends. */
export async function startRun(
  deps: RunDeps,
  input: { projectId: string; userId: string; conversationId?: string; message: string; mode?: Mode },
) {
  const { db, sandbox = new Sandboxes(), client } = deps;
  const { projectId, userId, mode = "implement" } = input;
  if (active.has(projectId)) throw new RunActiveError();
  const message = redact(input.message);
  const controller = new AbortController();
  active.set(projectId, controller);
  let context: RunContext;
  try {
    const conversation =
      (await findConversation(db, projectId, input.conversationId)) ??
      (await db.insert(conversations).values({ projectId, title: message.slice(0, 80) }).returning())[0];
    const [run] = await db.insert(runs)
      .values({ projectId, conversationId: conversation.id, status: "running" })
      .onConflictDoNothing().returning();
    if (!run) throw new RunActiveError();
    const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
    context = {
      db, sandbox, client, projectId, userId, mode, settings: project.instructions,
      runId: run.id, conversationId: conversation.id, signal: controller.signal,
    };
    await emit(db, conversation.id, { type: "user", text: message, mode });
    await emit(db, conversation.id, { type: "status", status: "running" });
  } catch (error) {
    active.delete(projectId);
    throw error;
  }
  const done = execute(context, message).finally(() => active.delete(projectId));
  done.catch((error: Error) => console.error("Run could not be closed:", error.message));
  return { runId: context.runId, conversationId: context.conversationId, done };
}

async function execute(context: RunContext, message: string) {
  const { db, sandbox, projectId, userId, runId, conversationId, signal } = context;
  let status: "done" | "stopped" | "failed" = "done";
  try {
    await sandbox.ensure(projectId);
    const summarizer = { projectId, userId, runId, slot: "orchestrator" as const, abortSignal: signal };
    if (await compactHistory(db, conversationId, summarizer, context.client)) {
      await emit(db, conversationId, { type: "notice", text: "Older messages were summarized to save tokens." });
    }
    await appendHistory(db, conversationId, [{ role: "user", content: message }]);
    context.repoFile = await loadRepoFile(sandbox, projectId);
    const answer = await runAgent(context, "orchestrator", await loadHistory(db, conversationId));
    if (context.mode === "plan") await emit(db, conversationId, { type: "plan", content: redact(answer) });
  } catch (error) {
    status = signal.aborted ? "stopped" : "failed";
    if (!signal.aborted) {
      const known = [BudgetError, MissingKeyError, ProviderError].some((type) => error instanceof type);
      const reason = redact(error instanceof Error ? error.message : String(error));
      await emit(db, conversationId, { type: "notice", text: known ? reason : `The run failed: ${reason}` });
    }
  }
  await db.update(runs).set({ status }).where(and(eq(runs.id, runId), eq(runs.status, "running")));
  await emit(db, conversationId, { type: "status", status });
}

/** `AGENTS.md`, else `CLAUDE.md`. Read once, so a run keeps the file it started with. */
async function loadRepoFile(sandbox: Workspace, projectId: string): Promise<RepoFile | undefined> {
  for (const path of ["AGENTS.md", "CLAUDE.md"]) {
    try {
      const content = (await sandbox.readFile(projectId, path)).toString();
      // One character past the cap tells the prompt that something was left out.
      return { path, content: content.slice(0, MAX_REPO_FILE_CHARS + 1) };
    } catch {
      // Missing or unreadable.
    }
  }
}

/** Cancels the model call and the sandbox command. Files already written stay. */
export function stopRun(projectId: string) {
  const controller = active.get(projectId);
  controller?.abort(new Error("Stopped by the user"));
  return Boolean(controller);
}

export const isRunActive = (projectId: string) => active.has(projectId);
