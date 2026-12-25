/**
 * Tasks across several repositories. A project's own repository is at the workspace root; each
 * further one is a repository of its own in `_repos/<dir>`, on the checkout's branch. Git work on
 * one of them reuses the single-repository code through `repositoryDeps` and `repositoryView`.
 */
import { and, asc, eq } from "drizzle-orm";

import type { Db } from "@/db";
import { projectMembers, projectRepositories, projects, users, workspaces, indexedFiles } from "@/db/schema";
import { getUserToken } from "@/lib/auth/tokens";
import { ChangesError, type ChangesSandbox } from "@/lib/changes";
import { withForge } from "@/lib/forges";
import { cloneUrl } from "@/lib/forges/config";
import { github, type GitHubClient } from "@/lib/github";
import { githubApp, type GitHubAppClient } from "@/lib/github-app";
import { ADD_REPOSITORY_SCRIPT, REMOVE_REPOSITORY_SCRIPT, runGit } from "@/sandbox/clone";
import { cloned } from "@/sandbox/cloned";
import { markBusy } from "@/sandbox/limit";
import { withWriteLock } from "@/sandbox/lock";
import { msg } from "@/lib/i18n";

export type Repository = typeof projectRepositories.$inferSelect;
export type RepositoryDeps = { github?: GitHubClient; app?: GitHubAppClient; git?: typeof runGit };
type Project = { id: string; userId: string; repository: string; forge?: string };
type Checkout = Project & { workspace?: string; workingBranch: string };

export const MAX_REPOSITORIES = 5;

export const repositoryPath = (repository: { dir: string }) => `_repos/${repository.dir}`;

export const listProjectRepositories = (db: Db, projectId: string) =>
  db.select().from(projectRepositories).where(eq(projectRepositories.projectId, projectId))
    .orderBy(asc(projectRepositories.dir));

export async function findProjectRepository(db: Db, projectId: string, dir: string) {
  const [row] = await db.select().from(projectRepositories)
    .where(and(eq(projectRepositories.projectId, projectId), eq(projectRepositories.dir, dir)));
  return row;
}

/** What this user can reach on the project's forge, through Plenum's installation. */
async function reachable(db: Db, project: Project, userId: string, deps: RepositoryDeps) {
  const { github: client, app } = withForge(
    { db, github: deps.github ?? github, app: deps.app ?? githubApp }, project.forge, userId,
  );
  return app.listRepositories(await getUserToken(db, userId, client));
}

/** The names of those of `repositories` the user cannot reach. No account on the forge reaches none. */
async function unreachable(db: Db, project: Project, userId: string, repositories: string[], deps: RepositoryDeps) {
  const found = new Set(
    (await reachable(db, project, userId, deps).catch(() => [])).map((repository) => repository.fullName),
  );
  return repositories.filter((name) => !found.has(name));
}

/** Only successes, and briefly: access taken away on the forge applies within a minute. */
const allowed = new Map<string, number>();
const ALLOWED_MS = 60_000;

/**
 * Whether the user may see the checkouts of a project, which hold the further repositories' code.
 * Always true for a project with one repository.
 */
export async function canReachRepositories(db: Db, project: Project, userId: string, deps: RepositoryDeps = {}) {
  const extra = await listProjectRepositories(db, project.id);
  if (!extra.length) return true;
  const key = `${userId}:${extra.map((r) => r.id).join(",")}`;
  if ((allowed.get(key) ?? 0) > Date.now()) return true;
  if ((await unreachable(db, project, userId, extra.map((r) => r.repository), deps)).length) return false;
  allowed.set(key, Date.now() + ALLOWED_MS);
  return true;
}

/** Before a run: the user running it, and the owner whose account clones, both reach every repository. */
export async function requireRepositories(
  db: Db, project: Project, userId: string, extra: Repository[], deps: RepositoryDeps = {},
) {
  for (const id of new Set([userId, project.userId])) {
    const missing = await unreachable(db, project, id, extra.map((r) => r.repository), deps);
    if (missing.length) {
      const who = id === userId ? "You do" : "The project's owner does";
      throw new ChangesError(`${who} not have access to ${missing.join(", ")}, so this task cannot run.`);
    }
  }
}

/** The owner's action. The list of repositories is the access check: the browser's id is not trusted. */
export async function addRepository(db: Db, project: Project, repositoryId: number, deps: RepositoryDeps = {}) {
  const found = (await reachable(db, project, project.userId, deps)).find((r) => r.id === repositoryId);
  if (!found) throw new ChangesError(msg("You or Plenum do not have access to that repository."));
  const extra = await listProjectRepositories(db, project.id);
  if (found.fullName === project.repository || extra.some((r) => r.repository === found.fullName)) {
    throw new ChangesError(msg("The project already has that repository."));
  }
  if (extra.length >= MAX_REPOSITORIES) throw new ChangesError(msg(`A project can have ${MAX_REPOSITORIES} further repositories.`));

  const members = await db.select({ userId: users.id, login: users.login }).from(projectMembers)
    .innerJoin(users, eq(users.id, projectMembers.userId)).where(eq(projectMembers.projectId, project.id));
  const without: string[] = [];
  for (const member of members) {
    if ((await unreachable(db, project, member.userId, [found.fullName], deps)).length) without.push(member.login);
  }
  if (without.length) {
    throw new ChangesError(msg(`Shared with people who cannot access ${found.fullName}: ${without.join(", ")}. Give them access or remove them first.`));
  }

  const base = found.fullName.split("/").at(-1)!.replace(/[^A-Za-z0-9._-]/g, "-").replace(/^[.-]+/, "") || "repository";
  let dir = base;
  for (let n = 2; extra.some((r) => r.dir === dir); n++) dir = `${base}-${n}`;
  const [row] = await db.insert(projectRepositories)
    .values({ projectId: project.id, repository: found.fullName, dir, baseBranch: found.defaultBranch })
    .returning();
  return row;
}

/** Deletes the repository's folder from every checkout, uncommitted work included. */
export async function removeRepository(db: Db, project: Project, id: string, deps: RepositoryDeps = {}) {
  const [row] = await db.delete(projectRepositories)
    .where(and(eq(projectRepositories.projectId, project.id), eq(projectRepositories.id, id))).returning();
  if (!row) return;
  // Search must not go on showing its files; the next run indexes the rest again.
  await db.delete(indexedFiles).where(eq(indexedFiles.projectId, project.id));
  const others = await db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.projectId, project.id));
  for (const checkout of [project.id, ...others.map((w) => w.id)]) {
    cloned.delete(`${checkout}:${row.id}`);
    await withWriteLock(checkout, () => (deps.git ?? runGit)(
      { projectId: checkout, script: REMOVE_REPOSITORY_SCRIPT, args: [row.dir], token: "" },
    )).catch((error: Error) => console.error("Could not delete a repository's folder:", error.message));
  }
}

const shared = globalThis as { plenumRepositoryClones?: Map<string, Promise<void>> };
const cloning = (shared.plenumRepositoryClones ??= new Map());

/** Clones into the checkout what it does not have yet. Cheap for a project with one repository. */
export async function ensureRepositories(db: Db, checkout: Checkout, deps: RepositoryDeps = {}) {
  const id = checkout.workspace ?? checkout.id;
  const extra = await listProjectRepositories(db, checkout.id);
  if (extra.every((r) => cloned.has(`${id}:${r.id}`))) return;
  let pending = cloning.get(id);
  if (!pending) {
    pending = cloneMissing(db, checkout, id, extra, deps).finally(() => cloning.delete(id));
    cloning.set(id, pending);
  }
  return pending;
}

async function cloneMissing(db: Db, checkout: Checkout, id: string, extra: Repository[], deps: RepositoryDeps) {
  // The stored project, so that branch checkouts and the first one behave alike.
  const [project] = await db.select().from(projects).where(eq(projects.id, checkout.id));
  const { app } = withForge(
    { db, github: deps.github ?? github, app: deps.app ?? githubApp }, project.forge, project.userId,
  );
  const found = await reachable(db, project, project.userId, deps);
  const done = markBusy(id);
  try {
    for (const row of extra) {
      if (cloned.has(`${id}:${row.id}`)) continue;
      const repository = found.find((r) => r.fullName === row.repository);
      if (!repository) throw new ChangesError(msg(`You or Plenum no longer have access to ${row.repository}.`));
      const token = await app.createCloneToken(repository.installationId, repository.id);
      try {
        const result = await withWriteLock(id, () => (deps.git ?? runGit)({
          projectId: id, script: ADD_REPOSITORY_SCRIPT, token,
          args: [cloneUrl(project.forge, row.repository), row.baseBranch, checkout.workingBranch, row.dir],
        }));
        if (result.exitCode !== 0) {
          throw new ChangesError(msg(`Could not clone ${row.repository}: ${result.stderr.toString().trim()}`));
        }
        cloned.add(`${id}:${row.id}`);
      } finally {
        await app.revokeToken(token).catch((e: Error) => console.error("Token revoke failed:", e.message));
      }
    }
  } finally {
    done();
  }
}

/** `$0` is the folder. A folder without its own `.git` would let Git act on the main repository. */
const ENTER = `[ ! -L _repos ] && [ ! -L "$0" ] && [ -d "$0/.git" ] && [ ! -L "$0/.git" ] && cd -- "$0" || { echo "$0 is not a repository in this task." >&2; exit 1; }
exec "$@"`;

/** The sandbox with every command run inside one of the further repositories. */
export function inRepository<S extends ChangesSandbox>(sandbox: S, repository: { dir: string }): S {
  const dir = repositoryPath(repository);
  return {
    ensure: (checkout: string) => sandbox.ensure(checkout),
    exec: (checkout: string, command: string[], options?: Parameters<S["exec"]>[2]) =>
      sandbox.exec(checkout, ["sh", "-c", ENTER, dir, ...command], options),
  } as S;
}

/** A checkout seen from one of its further repositories, for diffing, committing and publishing. */
export const repositoryView = <T extends Checkout>(checkout: T, repository: Repository) => ({
  ...checkout,
  repository: repository.repository,
  baseBranch: repository.baseBranch,
  /** Set for a further repository: CI repair, proof and reviews are about the main one only. */
  extra: repository.dir,
});

/** The same dependencies, with Git in the sandbox and in the token container pointed at one repository. */
export function repositoryDeps<D extends { sandbox: ChangesSandbox; git?: typeof runGit }>(deps: D, repository: Repository): D {
  const git = deps.git ?? runGit;
  return {
    ...deps,
    sandbox: inRepository(deps.sandbox, repository),
    git: ((command, config) => git({ ...command, dir: repositoryPath(repository) }, config)) as typeof runGit,
  };
}

/** What the agents are told about a task that spans repositories. */
export function repositoriesNote(main: string, extra: Repository[]) {
  return `This task spans several Git repositories. ${main} is at the workspace root. ` +
    extra.map((r) => `${r.repository} is in ${repositoryPath(r)}/.`).join(" ") +
    " Each is committed and published by itself, so keep each change in the repository it belongs to, and never" +
    " refer to one from another by a `_repos` path in code. Searching the root skips `_repos`: pass the folder as" +
    " the search path. Read a repository's AGENTS.md or CLAUDE.md before changing it.";
}
