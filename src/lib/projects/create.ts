import { randomUUID } from "node:crypto";

import { desc, eq } from "drizzle-orm";

import type { Db } from "@/db";
import { projects } from "@/db/schema";
import { deleteUserTokens, getUserToken } from "@/lib/auth/tokens";
import { ownBranch } from "@/lib/changes";
import { GitHubAuthError, type GitHubClient } from "@/lib/github";
import type { GitHubAppClient } from "@/lib/github-app";
import { cloneRepository } from "@/sandbox/clone";
import { Sandboxes } from "@/sandbox";

export type ProjectDeps = {
  db: Db;
  github: GitHubClient;
  app: GitHubAppClient;
  clone?: typeof cloneRepository;
  sandboxes?: Pick<Sandboxes, "ensure" | "remove">;
};

/** A message that is safe to show the user. */
export class ProjectError extends Error {
  constructor(public code: "repository" | "branch" | "missing-branch" | "clone") {
    super(`Could not create the project: ${code}`);
  }
}

const BRANCH = /^(?!-)(?!.*\.\.)[^\s~^:?*[\\\x00-\x1f\x7f]{1,250}$/;

export async function listRepositories({ db, github, app }: ProjectDeps, userId: string) {
  const token = await getUserToken(db, userId, github);
  try {
    return await app.listRepositories(token);
  } catch (error) {
    // Revoked: the next call asks the user to sign in again.
    if (error instanceof GitHubAuthError) await deleteUserTokens(db, userId);
    throw error;
  }
}

export function listProjects(db: Db, userId: string) {
  return db.select().from(projects).where(eq(projects.userId, userId)).orderBy(desc(projects.createdAt));
}

/** Clones the repository into a new sandbox. The project is stored only when that succeeds. */
export async function createProject(
  deps: ProjectDeps,
  userId: string,
  input: { repositoryId: number; baseBranch: string },
) {
  const { db, app, clone = cloneRepository, sandboxes = new Sandboxes() } = deps;
  const { baseBranch } = input;
  if (!BRANCH.test(baseBranch)) throw new ProjectError("branch");
  // The list is the access check: never trust a repository named by the browser.
  const repository = (await listRepositories(deps, userId)).find((r) => r.id === input.repositoryId);
  if (!repository) throw new ProjectError("repository");

  const id = randomUUID();
  const workingBranch = ownBranch(id);
  const token = await app.createCloneToken(repository.installationId, repository.id);
  try {
    await clone({
      projectId: id,
      url: `https://github.com/${repository.fullName}.git`,
      baseBranch,
      workingBranch,
      token,
    });
    await sandboxes.ensure(id);
    const [project] = await db.insert(projects)
      .values({ id, userId, repository: repository.fullName, baseBranch, workingBranch })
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
