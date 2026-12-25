/** A project's checkouts: each has a branch and a sandbox, so tasks in different ones run in parallel. */
import { randomUUID } from "node:crypto";

import { and, eq, isNotNull, sql } from "drizzle-orm";

import type { Db } from "@/db";
import { conversations, projects, workspaces } from "@/db/schema";
import { getUserToken } from "@/lib/auth/tokens";
import { runSetup } from "@/lib/devcontainer";
import { ownBranch } from "@/lib/changes";
import { github, type GitHubClient } from "@/lib/github";
import { withForge } from "@/lib/forges";
import { cloneUrl } from "@/lib/forges/config";
import { githubApp, type GitHubAppClient } from "@/lib/github-app";
import { cloneRepository, FETCH_SCRIPT, runGit } from "@/sandbox/clone";
import { ensureRepositories } from "@/lib/repositories";
import { markBusy } from "@/sandbox/limit";
import { msg } from "@/lib/i18n";

export type Project = typeof projects.$inferSelect;
/** A project seen from one checkout: `id` stays the project's, `workspace` names the sandbox. */
export type Checkout = Project & { workspace: string };

export type CloneDeps = { github?: GitHubClient; app?: GitHubAppClient; clone?: typeof cloneRepository; setup?: typeof runSetup; git?: typeof runGit };

/** The sandbox of a checkout: the project's own id stands for its first one. */
export const box = (project: { id: string; workspace?: string }) => project.workspace ?? project.id;

export async function checkoutOf(db: Db, project: Project, workspaceId?: string | null): Promise<Checkout> {
  if (!workspaceId || workspaceId === project.id) return { ...project, workspace: project.id };
  const [row] = await db.select().from(workspaces)
    .where(and(eq(workspaces.id, workspaceId), eq(workspaces.projectId, project.id)));
  if (!row) throw new Error(msg("That checkout was deleted."));
  return { ...project, workspace: row.id, workingBranch: row.branch };
}

/**
 * Where a new conversation goes: the first one gets the project's first checkout, which was cloned
 * with the project; each later one gets its own.
 */
export async function planWorkspace(db: Db, projectId: string): Promise<string | null> {
  const used = await db.$count(conversations, eq(conversations.projectId, projectId));
  if (!used) return null;
  return await takeSpare(db, projectId) ?? randomUUID();
}

/** Takes the checkout that was prepared ahead of time, if one is ready. */
async function takeSpare(db: Db, projectId: string) {
  const [taken] = await db.update(workspaces).set({ spare: false }).where(eq(workspaces.id, sql`(
    select ${workspaces.id} from ${workspaces}
    where ${workspaces.projectId} = ${projectId} and ${workspaces.spare} and ${workspaces.preparedAt} is not null
    limit 1 for update skip locked)`)).returning();
  return taken?.id;
}

export async function returnSpare(db: Db, id: string) {
  await db.update(workspaces).set({ spare: true }).where(and(eq(workspaces.id, id), isNotNull(workspaces.preparedAt)));
}

export async function addWorkspace(db: Db, projectId: string, id: string, branch = ownBranch(id), startFrom?: string) {
  await db.insert(workspaces).values({ id, projectId, branch, startFrom });
}

export async function createConversation(
  db: Db, projectId: string,
  values: Omit<typeof conversations.$inferInsert, "projectId" | "workspaceId">,
  workspaceId?: string | null,
) {
  if (workspaceId === undefined) workspaceId = await planWorkspace(db, projectId);
  if (workspaceId) await db.insert(workspaces).values({ id: workspaceId, projectId, branch: ownBranch(workspaceId) })
    .onConflictDoNothing();
  const [row] = await db.insert(conversations).values({ ...values, projectId, workspaceId }).returning();
  return row;
}

const shared = globalThis as { plenumClones?: Map<string, Promise<void>> };
const cloning = (shared.plenumClones ??= new Map());

/** Clones a new checkout on first use. Callers that arrive meanwhile wait for the same clone. */
export async function prepareCheckout(db: Db, checkout: Checkout, deps: CloneDeps = {}) {
  await prepareMain(db, checkout, deps);
  // A repository that cannot be cloned must not lock the owner out of the project; a run reports it.
  await ensureRepositories(db, checkout, deps)
    .catch((error: Error) => console.error("Could not add a repository to the checkout:", error.message));
}

function prepareMain(db: Db, checkout: Checkout, deps: CloneDeps) {
  const id = checkout.workspace;
  if (id === checkout.id) return Promise.resolve();
  let pending = cloning.get(id);
  if (!pending) {
    pending = clone(db, checkout, deps).finally(() => cloning.delete(id));
    cloning.set(id, pending);
  }
  return pending;
}

async function clone(db: Db, checkout: Checkout, deps: CloneDeps) {
  const [row] = await db.select().from(workspaces).where(eq(workspaces.id, checkout.workspace));
  if (!row) return;
  // A spare that was just taken may be behind the repository.
  const behind = row.ready && !row.spare && row.preparedAt !== null;
  if (row.ready && !behind) return;
  const { github: client, app } = withForge(
    { db, github: deps.github ?? github, app: deps.app ?? githubApp }, checkout.forge, checkout.userId,
  );
  const run = deps.clone ?? cloneRepository;
  const userToken = await getUserToken(db, checkout.userId, client);
  const repository = (await app.listRepositories(userToken)).find((r) => r.fullName === checkout.repository);
  if (!repository) throw new Error(msg(`You or Plenum no longer have access to ${checkout.repository}.`));
  const token = await app.createCloneToken(repository.installationId, repository.id);
  const done = markBusy(row.id);
  try {
    // A project made from an existing branch builds on it; one with a branch of Plenum's starts from the base.
    const home = checkout.homeBranch && checkout.homeBranch !== ownBranch(checkout.id) ? checkout.homeBranch : null;
    const from = row.startFrom ?? home ?? checkout.baseBranch;
    const request = { projectId: row.id, url: cloneUrl(checkout.forge, checkout.repository), workingBranch: row.branch, token };
    if (behind) {
      const caughtUp = await catchUp(deps.git ?? runGit, request, from).catch((error: Error) => {
        console.error("Could not update a prepared checkout, cloning it again:", error.message);
        return undefined;
      });
      if (caughtUp !== undefined) {
        if (caughtUp) await (deps.setup ?? runSetup)(db, checkout.id, row.id);
        await db.update(workspaces).set({ preparedAt: null }).where(eq(workspaces.id, row.id));
        return;
      }
    }
    await run({ ...request, baseBranch: from }).catch((error: Error) => {
      // The branch the project started on may have been merged and deleted since.
      // A scheduled run's own branch counts as deletable too, once its pull request is merged.
      if ((row.startFrom && row.startFrom !== ownBranch(row.id)) || from === checkout.baseBranch || !/Remote branch .* not found/i.test(error.message)) throw error;
      return run({ ...request, baseBranch: checkout.baseBranch });
    });
    await (deps.setup ?? runSetup)(db, checkout.id, row.id);
    await db.update(workspaces).set({ ready: true, ...(behind && { preparedAt: null }) }).where(eq(workspaces.id, row.id));
  } finally {
    done();
    await app.revokeToken(token).catch((e: Error) => console.error("Token revoke failed:", e.message));
  }
}

/** Moves an untouched checkout to the branch's newest commit, keeping what a build made. Says whether it moved. */
async function catchUp(git: typeof runGit, { projectId, url, token }: { projectId: string; url: string; token: string }, branch: string) {
  const run = async (script: string, args: string[], withToken = "") => {
    const result = await git({ projectId, script, args, token: withToken });
    if (result.exitCode !== 0) throw new Error(result.stderr.toString().trim() || `git exited with ${result.exitCode}`);
    return result.stdout.toString().trim();
  };
  const head = await run("git rev-parse HEAD", []);
  const latest = await run(FETCH_SCRIPT, [url, head, branch], token);
  if (latest === head) return false;
  await run('git -c core.hooksPath=/dev/null reset --quiet --hard "$1"', [latest]);
  return true;
}
