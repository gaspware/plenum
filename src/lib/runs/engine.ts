/**
 * Starts and stops runs. A checkout has at most one active run (the database enforces it), and
 * no more runs are active than sandboxes may run.
 */
import { and, desc, eq } from "drizzle-orm";

import type { Db } from "@/db";
import { conversations, projects, runs, users, type Checkpoint } from "@/db/schema";
import { alertInBackground } from "@/lib/alerts";
import { BudgetError, getMemberLimits } from "@/lib/agents/budget";
import { cheapModel } from "@/lib/agents/auto-models";
import { MissingKeyError, ProviderError } from "@/lib/agents/call";
import type { ModelClient } from "@/lib/agents/client";
import { ANDROID_IMAGE, ANDROID_NOTE, DOCKER_NOTE, serviceNote } from "@/lib/environment/catalog";
import { MAX_REPO_FILE_CHARS, type RepoFile } from "@/lib/agents/instructions";
import { officeNote } from "@/lib/files/vba";
import { repoMap } from "@/lib/agents/repo-map";
import { listCustomAgents } from "@/lib/custom-agents";
import { redact } from "@/lib/agents/redact";
import { COMMANDS, type CommandSpec } from "@/lib/commands";
import { stopPreview } from "@/lib/preview/process";
import { listFiles } from "@/lib/files";
import { ChangesError } from "@/lib/changes";
import { checkDone, NotDoneError, type Verdict } from "@/lib/done/check";
import { comparePages } from "@/lib/done/compare";
import { anyRule, describeRules, RETRIES, type DoneRules } from "@/lib/done/rules";
import { LocalUnavailableError } from "@/lib/local/relay";
import { openMcp } from "@/lib/mcp";
import { openPlugins, uniqueByName } from "@/lib/plugins";
import { notePrompt } from "@/lib/memory";
import { accountRules } from "@/lib/account-rules";
import { documentList, listDocuments } from "@/lib/claude-project";
import {
  ensureRepositories, inRepository, listProjectRepositories, repositoriesNote, repositoryPath, requireRepositories,
  type Repository,
} from "@/lib/repositories";
import { findImages, imageInfo, imageReference, saveImages, type Upload } from "@/lib/images";
import { MAX_IMAGES } from "@/lib/images/shared";
import { loadSkills } from "@/lib/skills";
import { findMentions, MAX_MENTIONS } from "@/lib/ui/file-mentions";
import { projectEnv } from "@/lib/variables";
import { recordAudit } from "@/lib/audit";
import { isStopped } from "@/lib/stop/state";
import { closeBuild, updatePlan } from "@/lib/plans";
import { createConversation, checkoutOf, planWorkspace, prepareCheckout, returnSpare, type CloneDeps } from "@/lib/workspaces";
import { Sandboxes } from "@/sandbox";
import { RunnerError, runnerOf } from "@/sandbox/placement";
import { membersMayRun } from "@/lib/projects/sharing";
import { connected } from "@/lib/runners/hub";
import { sandboxConfig } from "@/sandbox/config";
import { markBusy } from "@/sandbox/limit";

import { newTeam, runLead, type RunContext } from "./agent";
import { closeCheckpoint, takeCheckpoint } from "./checkpoints";
import { emit } from "./events";
import { StuckError } from "./stuck";
import { indexFiles } from "@/lib/search/index-files";
import { refreshGuide } from "@/lib/guide";
import { recordProof } from "./proof";
import { waitNotice } from "./waiting";
import { hasWaiting, holdQueued, takeSteering } from "./followups";
import { scoreRun } from "@/lib/scorecard";
import { appendHistory, compactHistory, loadHistory } from "./history";
import type { Mode, Workspace } from "./tools";
import { msg } from "@/lib/i18n";

export type RunDeps = {
  db: Db;
  sandbox?: Workspace;
  client?: ModelClient;
  /** Runs after the agents succeed, while the project is still busy. A throw fails the run. */
  after?: (signal: AbortSignal) => Promise<void>;
  /** For cloning a new checkout. */
  cloneDeps?: CloneDeps;
  /** False leaves the project's definition of done out, for a run it does not fit. */
  doneRules?: false;
  /** The caller sends its own alert, because the run's status does not say how the work ended. */
  quiet?: boolean;
  /** Nobody started this from a page, so a local model that is not there fails the run instead of pausing it. */
  unattended?: boolean;
  /** The message was written by a stranger, as a report is: no web or external tools, no file mentions. */
  untrusted?: boolean;
};

export class RunActiveError extends Error {
  constructor(message = "A run is already active for this task's checkout.") {
    super(message);
    this.name = "RunActiveError";
  }
}

type Claim = { projectId: string; run: boolean; ownerId?: string; controller: AbortController; ended: Promise<void>; end: () => void };

const shared = globalThis as {
  plenumRuns?: Map<string, Claim>;
  plenumClosing?: Set<string>;
  plenumIdle?: Map<string, (projectId: string) => void>;
};
/** What holds each checkout in this process: a run, or a change to its files or its deletion. */
const active = (shared.plenumRuns ??= new Map());
/** Projects being deleted. */
const closing = (shared.plenumClosing ??= new Set());

/** Throws when the checkout is taken or, for a run, when every sandbox already has one. */
function claim(
  projectId: string, workspace: string, run: boolean, owner?: { id: string; maxTasks: number | null },
): Claim {
  if (closing.has(projectId) || active.has(workspace)) throw new RunActiveError();
  if (run && atCapacity()) {
    throw new RunActiveError(msg("As many tasks as may run at once are running. This one has to wait."));
  }
  // Checked here, with no await before the claim is stored, so that two starts cannot both pass.
  if (run && owner && owner.maxTasks !== null && runningOf(owner.id) >= owner.maxTasks) {
    throw new RunActiveError(msg(`You have ${owner.maxTasks} tasks running, the most you may run at once. This one has to wait.`));
  }
  const controller = new AbortController();
  let resolve = () => {};
  const ended = new Promise<void>((done) => (resolve = done));
  const end = () => {
    active.delete(workspace);
    resolve();
  };
  const held = { projectId, run, ownerId: owner?.id, controller, ended, end };
  active.set(workspace, held);
  return held;
}

export const atCapacity = () => [...active.values()].filter((c) => c.run).length >= sandboxConfig().maxRunning;

const runningOf = (ownerId: string) => [...active.values()].filter((c) => c.run && c.ownerId === ownerId).length;

/** How many more tasks this user's projects may start now, under the limit the server's owner set. */
export async function taskSlots(db: Db, userId: string) {
  const { maxTasks } = await getMemberLimits(db, userId);
  return maxTasks === null ? Infinity : Math.max(0, maxTasks - runningOf(userId));
}

/** Stops any run in the checkout, waits for it, and keeps new ones out until the returned function is called. */
export async function holdCheckout(projectId: string, workspace = projectId) {
  for (let held = active.get(workspace); held; held = active.get(workspace)) {
    stopRun(workspace);
    await held.ended;
  }
  return claim(projectId, workspace, false).end;
}

/** The same for every checkout of a project. */
export async function holdProject(projectId: string) {
  closing.add(projectId);
  const mine = () => [...active].filter(([, held]) => held.projectId === projectId);
  for (let held = mine(); held.length; held = mine()) {
    for (const [workspace] of held) stopRun(workspace);
    await Promise.all(held.map(([, c]) => c.ended));
  }
  return () => void closing.delete(projectId);
}

/** Tells listeners that a checkout is free, after a run or a hold that queued work waited on. */
export const notifyIdle = (projectId: string) => shared.plenumIdle?.forEach((listener) => listener(projectId));

/** Called whenever a run ends, for work that was waiting. One listener per name. */
export function onIdle(name: string, listener: (projectId: string) => void) {
  (shared.plenumIdle ??= new Map()).set(name, listener);
}

export class StoppedError extends RunActiveError {
  constructor() {
    super(msg("Everything is stopped. Resume first."));
  }
}

/** Ends every run of these projects. Returns how many there were. */
export function stopRunsOf(projectIds: Set<string>) {
  const mine = [...active].filter(([, held]) => held.run && projectIds.has(held.projectId));
  for (const [workspace] of mine) stopRun(workspace);
  return mine.length;
}

export async function findConversation(db: Db, projectId: string, id?: string) {
  if (id && !/^[0-9a-f-]{36}$/i.test(id)) return undefined;
  const [row] = await db.select().from(conversations)
    .where(and(eq(conversations.projectId, projectId), id ? eq(conversations.id, id) : undefined))
    .orderBy(desc(conversations.createdAt)).limit(1);
  return row;
}

export class TerminalProjectError extends Error {
  constructor() {
    super("This is a terminal project. Plenum's agents do not run in it.");
    this.name = "TerminalProjectError";
  }
}

/** Stores the message and runs the agents in the background. `done` settles when the run ends. */
export async function startRun(
  deps: RunDeps,
  input: {
    projectId: string; userId: string; conversationId?: string; message: string; mode?: Mode;
    /** For a new conversation: the checkout to use, null for the first. Its own when left out. */
    workspaceId?: string | null;
    /** For a new conversation; defaults to the start of the message. */
    title?: string;
    images?: Upload[];
    /** The approved plan this run builds. */
    planId?: string;
    /** Images from earlier in the conversation, to show again, as when a plan is approved. */
    imageIds?: string[];
    /** Caps this run alone, within the project's limits. */
    limits?: { maxTokens: number; maxUsd: number | null };
    /** Who or what started the run, for the activity log. The user when left out. */
    actor?: string;
  },
) {
  const { db, sandbox = new Sandboxes(), client } = deps;
  const { projectId, userId, mode = "implement" } = input;
  const [target] = await db.select({ kind: projects.kind, userId: projects.userId, runnerId: projects.runnerId, docker: projects.docker })
    .from(projects).where(eq(projects.id, projectId));
  if (target?.kind === "terminal") throw new TerminalProjectError();
  if (target && userId !== target.userId && !(await membersMayRun(db, target))) {
    throw new RunnerError(msg("This project runs on its owner's computer, which does not take members' tasks."));
  }
  const message = redact((await projectEnv(db, projectId)).scrub(input.message));
  const existing = input.conversationId ? await findConversation(db, projectId, input.conversationId) : undefined;
  const workspaceId = existing ? existing.workspaceId
    : input.workspaceId !== undefined ? input.workspaceId : await planWorkspace(db, projectId);
  const workspace = workspaceId ?? projectId;
  // The project owner's limit: an editor's run counts against it, like its budget.
  const ownerId = target?.userId ?? userId;
  const { maxTasks } = await getMemberLimits(db, ownerId);
  let claimed: Claim;
  try {
    claimed = claim(projectId, workspace, true, { id: ownerId, maxTasks });
  } catch (error) {
    // A prepared checkout taken for a task that did not start stays prepared.
    if (!existing && input.workspaceId === undefined && workspaceId) await returnSpare(db, workspaceId);
    throw error;
  }
  const { controller, end } = claimed;
  let context: RunContext;
  try {
    // After the claim, so that a stop either finds this run or is seen here.
    if (await isStopped(db, ownerId)) throw new StoppedError();
    // No id starts a new conversation.
    const conversation = existing ??
      (await createConversation(db, projectId, { title: (input.title ?? message).slice(0, 80) }, workspaceId));
    const [run] = await db.insert(runs)
      .values({ projectId, workspaceId, conversationId: conversation.id, status: "running", planId: input.planId, ...input.limits })
      .onConflictDoNothing().returning();
    if (!run) throw new RunActiveError();
    const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
    context = {
      db, sandbox, client, projectId, workspace, userId, mode, settings: project.instructions,
      runId: run.id, conversationId: conversation.id, signal: controller.signal, saves: { count: 0 },
      steer: () => steer(context), steered: [], delivered: 0, team: newTeam(), planId: input.planId,
      unattended: deps.unattended ?? deps.quiet, untrusted: deps.untrusted, model: conversation.model ?? undefined,
      environment: [
        serviceNote(project.services), project.sandboxImage === ANDROID_IMAGE && ANDROID_NOTE,
        project.docker && project.runnerId && DOCKER_NOTE,
      ].filter(Boolean).join("\n") || undefined,
    };
    const attached = [
      ...(await findImages(db, conversation.id, input.imageIds ?? [])),
      ...(await saveImages(db, conversation.id, input.images ?? [])),
    ].slice(0, MAX_IMAGES);
    if (attached.length) context.images = attached;
    const actor = input.actor ??
      (await db.select({ login: users.login }).from(users).where(eq(users.id, userId)))[0]?.login;
    await recordAudit(db, project, "run", mode, actor);
    await emit(db, conversation.id, { type: "user", text: message, mode, images: context.images?.map(imageInfo) });
    await emit(db, conversation.id, { type: "status", status: "running" });
  } catch (error) {
    end();
    throw error;
  }
  // Kept running while the run uses it.
  const release = markBusy(workspace, controller.signal);
  const done = execute(context, message, deps).finally(() => {
    release();
    end();
    notifyIdle(projectId);
  });
  done.catch((error: Error) => console.error("Run could not be closed:", error.message));
  return { runId: context.runId, conversationId: context.conversationId, done };
}

async function execute(context: RunContext, message: string, { after, quiet, cloneDeps, doneRules }: RunDeps) {
  const { db, sandbox, projectId, workspace, userId, runId, conversationId, signal } = context;
  let status: "done" | "stopped" | "failed" = "done";
  let checkpoint: Checkpoint | undefined;
  let proven: Pick<Verdict, "tests"> = {};
  let notDone = false;
  let stuck = false;
  let rules: DoneRules = {};
  try {
    const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
    const runner = project.runnerId ? await runnerOf(projectId) : null;
    if (runner && !runner.revokedAt && !connected().includes(runner.id)) {
      await emit(db, conversationId, { type: "notice", text: `Waiting for the computer "${runner.name}" to come online.` });
    }
    const repositories = await listProjectRepositories(db, projectId);
    if (repositories.length) await requireRepositories(db, project, userId, repositories, cloneDeps);
    const checkout = await checkoutOf(db, project, workspace);
    await prepareCheckout(db, checkout, cloneDeps);
    // Again, to fail the run with the reason when a repository could not be cloned.
    if (repositories.length) await ensureRepositories(db, checkout, cloneDeps);
    signal.throwIfAborted();
    await sandbox.ensure(workspace);
    if (context.planId) await updatePlan(db, projectId, context.planId, { status: "building", doneSteps: [] });
    // Most commands cannot change files; one with a shell could.
    if (context.mode === "implement" || (COMMANDS[context.mode] as CommandSpec).runs) {
      checkpoint = await takeCheckpoint(sandbox, workspace, runId, repositories).catch((error: Error) => {
        console.error("No checkpoint for this run:", error.message);
        return undefined;
      });
      // Stored now, so that a run cut off by a restart can still be undone.
      if (checkpoint) {
        await db.update(runs).set({ checkpoint }).where(eq(runs.id, runId));
        context.steps = { count: 0 };
      }
    }
    const summarizer = { projectId, userId, runId, slot: "orchestrator" as const, abortSignal: signal, onWait: waitNotice(context),
      target: context.model, pinned: Boolean(context.model),
    };
    if (await compactHistory(db, conversationId, summarizer, context.client)) {
      await emit(db, conversationId, { type: "notice", text: "Older messages were summarized to save tokens." });
    }
    const text = message + (context.untrusted ? "" : await mentionNote(sandbox, workspace, message));
    const content = context.images
      ? [{ type: "text" as const, text }, ...context.images.map(imageReference)]
      : text;
    await appendHistory(db, conversationId, [{ role: "user", content }]);
    context.repoFile = await loadRepoFile(sandbox, workspace);
      context.officeNote = await loadOfficeNote(sandbox, workspace);
    context.repoMap = await loadRepoMap(context, repositories);
    if (context.mode === "implement" && doneRules !== false) rules = project.doneRules;
    if (anyRule(rules)) {
      const text = `A change in this project is done only when:\n${describeRules(rules)}`;
      context.environment = [context.environment, text].filter(Boolean).join("\n\n");
    }
    if (repositories.length) {
      context.repositories = repositories.map(repositoryPath);
      context.environment = [context.environment, repositoriesNote(project.repository, repositories)].filter(Boolean).join("\n\n");
    }
    context.documents = await listDocuments(db, projectId);
    context.notes = [
      await accountRules(db, project.userId),
      context.documents.length ? documentList(context.documents) : undefined,
      await notePrompt(db, projectId),
    ].filter(Boolean).join("\n\n") || undefined;
    context.skills = await loadSkills(db, sandbox, workspace, userId);
    context.customAgents = await listCustomAgents(db, userId);
    if (!context.model) context.cheap = await cheapModel(db, projectId, userId);
    if (!context.untrusted) {
      context.mcp = await openMcp(db, projectId);
      context.plugins = await openPlugins(db, projectId);
      // The user's own and the repository's come first, and keep a shared name.
      context.skills = uniqueByName([...context.skills, ...context.plugins.skills]);
      context.customAgents = uniqueByName([...context.customAgents, ...context.plugins.agents]);
    }
    await runLead(context, await loadHistory(db, conversationId));
    signal.throwIfAborted();
    if (checkpoint && !context.team.savedPlan && anyRule(rules)) proven = await meetRules(context, checkpoint, rules);
    await after?.(signal);
  } catch (error) {
    stuck = error instanceof StuckError;
    status = signal.aborted || stuck ? "stopped" : "failed";
    notDone = error instanceof NotDoneError;
    if (!signal.aborted) {
      const known = [BudgetError, ChangesError, LocalUnavailableError, MissingKeyError, NotDoneError, ProviderError, StuckError].some((type) => error instanceof type);
      const { scrub } = await projectEnv(db, projectId);
      const reason = redact(scrub(error instanceof Error ? error.message : String(error)));
      await emit(db, conversationId, { type: "notice", text: known ? reason : `The run failed: ${reason}`, failed: !stuck });
    }
  }
  await context.mcp?.close();
  // A game left running would keep a processor busy.
  if ((COMMANDS[context.mode as keyof typeof COMMANDS] as CommandSpec | undefined)?.plays) {
    await stopPreview(sandbox, workspace).catch((error: Error) => console.error("Could not stop the game:", error.message));
  }
  if (context.planId) await closeBuild(db, projectId, context.planId, status === "done");
  // Kept for the next run if this one ended before the orchestrator read them.
  const unread = context.steered.slice(context.delivered);
  if (unread.length) await appendHistory(db, conversationId, unread);
  const files = checkpoint ? await recordChanges(context, checkpoint) : 0;
  await scoreRun(db, runId, status, files > 0);
  // A run that could not change files has no checkpoint, and nothing new to index.
  if (checkpoint) await indexFiles(db, sandbox, { projectId, workspace, conversationId, repositories: await listProjectRepositories(db, projectId) })
    .catch((error: Error) => console.error("Could not index the files for search:", error.message));
  // Not waited for: the task is done.
  if (checkpoint) void refreshGuide(db, projectId, context.client).catch((error: Error) => console.error("Could not update the project guide:", error.message));
  // Still running, so Stop also ends the tests.
  if ((status === "done" || notDone) && !context.team.savedPlan) {
    // Pictures are extra, so failing to take them changes nothing about the run.
    const compared = rules.compare && checkpoint && files
      ? await comparePages(context, checkpoint.before)
        .catch((error: Error) => void console.error("Could not compare the pages:", error.message))
      : undefined;
    await recordProof(context, files, { ...proven, compared: compared || undefined });
  }
  await db.update(runs).set({ status }).where(and(eq(runs.id, runId), eq(runs.status, "running")));
  await emit(db, conversationId, { type: "status", status });
  // A plan waits for approval, so nothing should run over it.
  if (status !== "done" || context.team.savedPlan) await holdQueued(db, projectId, workspace);
  // The next message starts by itself; its end is the one worth an alert.
  else if (await hasWaiting(db, projectId, workspace)) return;
  // Sent even for a quiet run, whose caller only sees that it stopped.
  if (stuck) return alertInBackground(db, { projectId, conversationId, alert: "stuck" });
  // Whoever stopped a run already knows.
  if (quiet || status === "stopped") return;
  const alert = status === "failed" ? "failed" : context.team.savedPlan ? "plan" : "finished";
  alertInBackground(db, { projectId, conversationId, alert });
}

/** Sends the agents back to what the definition of done still asks for, and gives up after a few tries. */
async function meetRules(context: RunContext, checkpoint: Checkpoint, rules: DoneRules) {
  const { db, sandbox, workspace, runId, conversationId, signal } = context;
  for (let attempt = 0; ; attempt++) {
    const closed = await closeCheckpoint(sandbox, workspace, runId, checkpoint);
    // A question answered without changing anything has nothing to meet.
    if (!closed.files.length) return {};
    const { failures, unchecked, tests } = await checkDone(
      context, rules, closed.files.map((file) => file.path), closed.checkpoint,
    );
    signal.throwIfAborted();
    if (!failures.length) {
      // What cannot be checked is not met either, and another try would not change that.
      if (unchecked.length) throw new NotDoneError(unchecked.join(" "));
      return { tests };
    }
    const list = [...failures, ...unchecked].map((f) => `- ${f}`).join("\n");
    if (attempt >= RETRIES) throw new NotDoneError(`After ${RETRIES} more tries:\n${list}`);
    await emit(db, conversationId, { type: "notice", text: `Not done yet, trying again (${attempt + 1} of ${RETRIES}):\n${list}` });
    await appendHistory(db, conversationId, [{
      role: "user",
      content: `Plenum checked the definition of done, and the task does not meet it yet:\n${list}\n\n` +
        "Fix this. Do not delete, skip or weaken tests, and do not get around a check. " +
        "If it cannot be done, say why.",
    }]);
    await runLead(context, await loadHistory(db, conversationId));
    signal.throwIfAborted();
  }
}

/** Moves waiting instructions into the running run. */
async function steer(context: RunContext) {
  const { db, sandbox, workspace, conversationId, mode } = context;
  for (const { text, imageIds } of await takeSteering(db, conversationId)) {
    const images = await findImages(db, conversationId, imageIds);
    if (images.length) context.images = [...(context.images ?? []), ...images].slice(-MAX_IMAGES);
    await emit(db, conversationId, {
      type: "user", text, mode, steered: true, images: images.length ? images.map(imageInfo) : undefined,
    });
    const content = `The user added this while you were working. Follow it from here on:\n\n${text}` +
      await mentionNote(sandbox, workspace, text);
    context.steered.push({
      role: "user",
      content: images.length ? [{ type: "text", text: content }, ...images.map(imageReference)] : content,
    });
  }
}

/** Points the agent at the files named with `@`. Paths only: it reads as much of them as it needs. */
async function mentionNote(sandbox: Workspace, workspace: string, message: string) {
  if (!message.includes("@")) return "";
  const listing = await listFiles(sandbox, workspace).catch(() => null);
  const paths = [...new Set(findMentions(message, listing?.paths ?? []).map((m) => m.path))].slice(0, MAX_MENTIONS);
  if (!paths.length) return "";
  return `\n\nThe user pointed at these files with @ (paths from the repository root). Read them first, without searching for them:\n${paths.join("\n")}`;
}

const MAX_LISTED_FILES = 50;

/** Also for failed and stopped runs, which are the ones most worth undoing. */
async function recordChanges({ db, sandbox, workspace, runId, conversationId }: RunContext, before: Checkpoint) {
  try {
    const { checkpoint, files } = await closeCheckpoint(sandbox, workspace, runId, before);
    await db.update(runs).set({ checkpoint: files.length ? checkpoint : null }).where(eq(runs.id, runId));
    if (!files.length) return 0;
    await emit(db, conversationId, { type: "changes", runId, files: files.slice(0, MAX_LISTED_FILES), total: files.length });
    return files.length;
  } catch (error) {
    console.error("Could not record the run's changes:", (error as Error).message);
    return 0;
  }
}

/** `AGENTS.md`, else `CLAUDE.md`. Read once, so a run keeps the file it started with. */
async function loadRepoFile(sandbox: Workspace, workspace: string): Promise<RepoFile | undefined> {
  for (const path of ["AGENTS.md", "CLAUDE.md"]) {
    try {
      const content = (await sandbox.readFile(workspace, path)).toString();
      // One character past the cap tells the prompt that something was left out.
      return { path, content: content.slice(0, MAX_REPO_FILE_CHARS + 1) };
    } catch {
      // Missing or unreadable.
    }
  }
}

async function loadOfficeNote(sandbox: Workspace, workspace: string) {
  const found = async (args: string[]) => {
    try {
      const { exitCode, stdout } = await sandbox.exec(workspace, ["git", ...args]);
      return exitCode === 0 && stdout.length > 0;
    } catch {
      return false;
    }
  };
  // A header only exported modules have, so LaTeX classes and other .bas files do not count.
  const vba = await found(["grep", "--untracked", "-lI", "-e", "^Attribute VB_Name", "--", "*.bas", "*.cls", "*.frm"]);
  const officeScripts = await found(["grep", "--untracked", "-l", "-F", "ExcelScript.Workbook", "--", "*.ts", "*.osts"]);
  return officeNote({ vba, officeScripts }) || undefined;
}

async function loadRepoMap({ db, sandbox, projectId, workspace, signal }: RunContext, repositories: Repository[]) {
  const command = ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"];
  const list = async (box: Workspace, prefix: string) => {
    const { exitCode, stdout } = await box.exec(workspace, command, { signal });
    if (exitCode !== 0) return "";
    return String(stdout).split("\0").filter(Boolean).map((path) => `${prefix}${path}\0`).join("");
  };
  try {
    let files = await list(sandbox, "");
    for (const repository of repositories) {
      files += await list(inRepository(sandbox, repository), `${repositoryPath(repository)}/`);
    }
    if (!files) return undefined;
    // Before the map is cut, which could otherwise split a secret.
    const { scrub } = await projectEnv(db, projectId);
    return repoMap(scrub(files));
  } catch {
    // Agents can still explore on their own.
    return undefined;
  }
}

/** Cancels the model call and the sandbox command in a checkout. Files already written stay. */
export function stopRun(workspace: string) {
  const controller = active.get(workspace)?.controller;
  controller?.abort(new Error(msg("Stopped by the user")));
  return Boolean(controller);
}

export const isRunActive = (workspace: string) => active.has(workspace);
