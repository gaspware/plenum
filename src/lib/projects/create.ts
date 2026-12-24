import { randomUUID } from "node:crypto";

import { desc, eq } from "drizzle-orm";

import type { Db } from "@/db";
import { projects, type ProjectKind } from "@/db/schema";
import { deleteUserTokens, getUserToken } from "@/lib/auth/tokens";
import { ownBranch } from "@/lib/changes";
import { cloneUrl, type ForgeId, type OtherForge } from "@/lib/forges/config";
import { GitHubAuthError, type GitHubClient } from "@/lib/github";
import type { BranchClient, GitHubAppClient } from "@/lib/github-app";
import { cloneRepository } from "@/sandbox/clone";
import { Sandboxes } from "@/sandbox";

export type ProjectDeps = {
  db: Db;
  github: GitHubClient;
  app: GitHubAppClient & BranchClient;
  clone?: typeof cloneRepository;
  sandboxes?: Pick<Sandboxes, "ensure" | "remove">;
};

/** A message that is safe to show the user. */
export class ProjectError extends Error {
  constructor(public code: "repository" | "branch" | "default-branch" | "branch-exists" | "missing-branch" | "clone") {
    super(`Could not create the project: ${code}`);
  }
}

const BRANCH = /^(?!-)(?!.*\.\.)[^\s~^:?*[\\\x00-\x1f\x7f]{1,250}$/;

export async function listRepositories(
  { db, github, app }: { db: Db; github: GitHubClient; app: GitHubAppClient },
  userId: string,
) {
  const token = await getUserToken(db, userId, github);
  try {
    return await app.listRepositories(token);
  } catch (error) {
    // Revoked: the next call asks the user to sign in again.
    if (error instanceof GitHubAuthError) await deleteUserTokens(db, userId, (github as { forge?: OtherForge }).forge);
    throw error;
  }
}

export function listProjects(db: Db, userId: string) {
  return db.select().from(projects).where(eq(projects.userId, userId)).orderBy(desc(projects.pinned), desc(projects.createdAt));
}

/** The list is the access check: never trust a repository named by the browser. */
async function findRepository(deps: ProjectDeps, userId: string, repositoryId: number) {
  const repository = (await listRepositories(deps, userId)).find((r) => r.id === repositoryId);
  if (!repository) throw new ProjectError("repository");
  return repository;
}

async function branchNames({ db, github, app }: ProjectDeps, userId: string, repository: string) {
  return app.listBranches(await getUserToken(db, userId, github), repository);
}

export async function listBranches(deps: ProjectDeps, userId: string, repositoryId: number) {
  const { fullName, defaultBranch } = await findRepository(deps, userId, repositoryId);
  return { defaultBranch, branches: await branchNames(deps, userId, fullName) };
}

/**
 * Either `branch`, an existing one to continue, or a new one: `newBranch`
 * (automatic when empty) starting at `from` (the default branch when empty).
 */
export type ProjectInput = { forge?: ForgeId; repositoryId: number; branch?: string; newBranch?: string; from?: string; kind?: ProjectKind };

/** Clones the repository into a new sandbox. The project is stored only when that succeeds. */
export async function createProject(
  deps: ProjectDeps,
  userId: string,
  input: ProjectInput,
) {
  const { db, app, clone = cloneRepository, sandboxes = new Sandboxes() } = deps;
  const forge = input.forge ?? "github";
  const { branch, newBranch, from } = input;
  if ([branch, newBranch, from].some((name) => name && !BRANCH.test(name))) throw new ProjectError("branch");
  const repository = await findRepository(deps, userId, input.repositoryId);
  const { defaultBranch } = repository;
  // Plenum never pushes to the default branch, so it cannot be worked on directly.
  if (branch === defaultBranch || newBranch === defaultBranch) throw new ProjectError("default-branch");
  if (newBranch && (await branchNames(deps, userId, repository.fullName)).includes(newBranch)) {
    throw new ProjectError("branch-exists");
  }

  const id = randomUUID();
  const workingBranch = branch || newBranch || ownBranch(id);
  // Pull requests from an existing branch go to the default branch.
  const baseBranch = branch ? defaultBranch : from || defaultBranch;
  const token = await app.createCloneToken(repository.installationId, repository.id);
  try {
    await clone({
      projectId: id,
      url: cloneUrl(forge, repository.fullName),
      baseBranch: branch || baseBranch,
      workingBranch,
      token,
    });
    await sandboxes.ensure(id);
    const [project] = await db.insert(projects)
      .values({ id, userId, forge, repository: repository.fullName, baseBranch, workingBranch, homeBranch: workingBranch, kind: input.kind })
      .returning();
    return project;
  } catch (error) {
    console.error("Project setup failed:", error instanceof Error ? error.message : error);
    await sandboxes.remove(id).catch((e: Error) => console.error("Sandbox cleanup failed:", e.message));
    const missing = error instanceof Error && /Remote branch .* not found/i.test(error.message);
    throw new ProjectError(missing ? "missing-branch" : "clone");
  } finally {
    // It expires within the hour anyway.
    await app.revokeToken(token).catch((e: Error) => console.error("Token revoke failed:", e.message));
  }
}
