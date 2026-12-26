/** A new conversation that continues from an earlier message, with a checkout of its own. */
import { randomUUID } from "node:crypto";

import { and, asc, eq, gt, lt, lte, notInArray, sql } from "drizzle-orm";

import type { Db } from "@/db";
import { conversations, messageImages, runEvents, runs } from "@/db/schema";
import { ChangesError } from "@/lib/changes";
import { MAX_TITLE } from "@/lib/tasks";
import { inRepository, listProjectRepositories } from "@/lib/repositories";
import { checkoutOf, createConversation, prepareCheckout, type CloneDeps, type Project } from "@/lib/workspaces";
import { withWriteLock } from "@/sandbox/lock";

import { appendHistory } from "./history";
import type { Workspace } from "./tools";
import { msg } from "@/lib/i18n";

const notSteered = sql`coalesce(${runEvents.payload}->>'steered', 'false') <> 'true'`;

/**
 * From a message of the user's, the branch holds what came before it, and the message is returned to
 * be written again. From an answer, it holds everything up to the end of that exchange. With `step`,
 * from an answer or a tool call, it holds everything up to the end of that step, files included.
 */
export async function branchConversation(
  db: Db, sandbox: Workspace, project: Project, conversationId: string, eventId: number, cloneDeps?: CloneDeps,
  step = false,
) {
  const [source] = await db.select().from(conversations)
    .where(and(eq(conversations.projectId, project.id), eq(conversations.id, conversationId)));
  const [event] = source ? await db.select().from(runEvents)
    .where(and(eq(runEvents.conversationId, conversationId), eq(runEvents.id, eventId))) : [];
  if (!event || !(step ? ["user", "text", "tool", "tool_result", "screenshot", "display"] : ["user", "text"]).includes(event.type)) {
    throw new ChangesError(msg("There is no such message."));
  }
  const own = event.type === "user" && !(event.payload as { steered?: boolean }).steered;
  const [next] = own ? [event] : await db.select().from(runEvents).where(and(
    eq(runEvents.conversationId, conversationId), eq(runEvents.type, "user"), gt(runEvents.id, eventId), notSteered,
  )).orderBy(asc(runEvents.id)).limit(1);
  // A step ends where its history is stored; a run cut off in the middle of one has none.
  const [stored] = step && !own ? await db.select({ id: runEvents.id }).from(runEvents).where(and(
    eq(runEvents.conversationId, conversationId), eq(runEvents.type, "history"), gt(runEvents.id, eventId),
    next ? lt(runEvents.id, next.id) : undefined,
  )).orderBy(asc(runEvents.id)).limit(1) : [];
  const last = step && !own ? stored?.id ?? eventId : undefined;
  // "changes" and "undo" belong to the original's checkout.
  const rows = await db.select().from(runEvents).where(and(
    eq(runEvents.conversationId, conversationId),
    last !== undefined ? lte(runEvents.id, last) : next ? lt(runEvents.id, next.id) : undefined,
    notInArray(runEvents.type, ["changes", "undo"]),
  )).orderBy(asc(runEvents.id));

  const title = `${source.title.slice(0, MAX_TITLE - 9)} (branch)`;
  const branch = await createConversation(db, project.id, { title, model: source.model }, randomUUID());

  // Images belong to a conversation, so the branch gets copies under new ids.
  const ids = new Map<string, string>();
  for (const { id, ...image } of await db.select().from(messageImages)
    .where(eq(messageImages.conversationId, conversationId))) {
    const [copy] = await db.insert(messageImages).values({ ...image, conversationId: branch.id })
      .returning({ id: messageImages.id });
    ids.set(id, copy.id);
  }
  for (const { type, payload, createdAt } of rows) {
    let json = JSON.stringify(payload);
    for (const [from, to] of ids) json = json.replaceAll(from, to);
    await db.insert(runEvents).values({ conversationId: branch.id, type, payload: JSON.parse(json), createdAt });
  }

  let note = "";
  try {
    const from = await checkoutOf(db, project, source.workspaceId);
    const to = await checkoutOf(db, project, branch.workspaceId);
    await prepareCheckout(db, to, cloneDeps);
    // The files as they were when the first run left out of the branch started.
    let before = next ? await snapshotBefore(db, conversationId, next.createdAt) : undefined;
    if (last !== undefined) {
      // As after the latest step that could change files, else as when its run started.
      const asked = rows.findLastIndex((row) => row.type === "user" && !(row.payload as { steered?: boolean }).steered);
      const taken = rows.slice(asked + 1).map((row) => (row.payload as { snapshot?: string }).snapshot).findLast(Boolean);
      before = taken ?? await snapshotBefore(db, conversationId, rows[asked].createdAt);
      if (!before) {
        note = "The files from that step are no longer kept, so this branch has the task's current files.";
        await db.insert(runEvents).values({ conversationId: branch.id, type: "notice", payload: { text: note } });
      }
    }
    await carryFiles(sandbox, from.workspace, to.workspace, before);
    // Further repositories have no checkpoint per step: they come over as they are now.
    for (const repository of await listProjectRepositories(db, project.id)) {
      await carryFiles(inRepository(sandbox, repository), from.workspace, to.workspace);
    }
  } catch (error) {
    console.error("Could not carry files to the branch:", error);
    note = "The files of the original task could not be copied, so this branch starts from the project's branch.";
    await db.insert(runEvents).values({ conversationId: branch.id, type: "notice", payload: { text: note } });
  }
  await appendHistory(db, branch.id, [{
    role: "user",
    content: `Note: this conversation was branched into a new checkout. ${note} Read files again before editing them.`,
  }]);

  const draft = own ? (event.payload as { text: string }).text : "";
  return { conversationId: branch.id, title, draft };
}

/** The checkpoint of the first run, from the one that was going at `time`, that has one. */
async function snapshotBefore(db: Db, conversationId: string, time: Date) {
  const all = await db.select({ checkpoint: runs.checkpoint, createdAt: runs.createdAt }).from(runs)
    .where(eq(runs.conversationId, conversationId)).orderBy(asc(runs.createdAt));
  const at = all.findLastIndex((run) => run.createdAt <= time);
  return all.slice(Math.max(0, at)).find((run) => run.checkpoint)?.checkpoint!.before;
}

/** `$1` is the commit the other checkout is on, `$2` a snapshot to take instead of the files as they are. */
const PATCH = `
set -eu
g() { git -c core.hooksPath=/dev/null -c core.fsmonitor=false -c commit.gpgsign=false "$@"; }
g cat-file -e "$1^{commit}"
tree="\${2:-}"
if [ -z "$tree" ]; then
  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  cp -p "$(git rev-parse --git-path index)" "$work/index"
  GIT_INDEX_FILE="$work/index" g add -A
  tree=$(GIT_INDEX_FILE="$work/index" g write-tree)
fi
g diff --binary --no-ext-diff --no-textconv "$1" "$tree"
`;

/** Makes a fresh checkout hold another's files, its own commits showing as uncommitted changes. */
export async function carryFiles(sandbox: Workspace, from: string, to: string, snapshot?: string) {
  await sandbox.ensure(to);
  await sandbox.ensure(from);
  const check = (result: Awaited<ReturnType<Workspace["exec"]>>) => {
    if (result.exitCode !== 0 || result.truncated) throw new Error(String(result.stderr) || msg("The changes are too large."));
    return result.stdout;
  };
  const head = String(check(await sandbox.exec(to, ["git", "rev-parse", "HEAD"]))).trim();
  const patch = check(await withWriteLock(from, () =>
    sandbox.exec(from, ["sh", "-c", PATCH, "sh", head, ...(snapshot ? [snapshot] : [])])));
  if (!patch.length) return;
  check(await withWriteLock(to, () => sandbox.exec(to, ["git", "apply", "--whitespace=nowarn"], { stdin: Buffer.from(patch) })));
}
