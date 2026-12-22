import { eq } from "drizzle-orm";

import { users } from "@/db/schema";
import { deleteUserTokens, getUserToken } from "@/lib/auth/tokens";
import { GitHubAuthError } from "@/lib/github";
import { GitHubRequestError, type NewRepository, type Owner, type RepositoryCreator } from "@/lib/github-app";

import { createProject, type ProjectDeps } from "./create";

export type NewRepositoryDeps = ProjectDeps & { app: ProjectDeps["app"] & RepositoryCreator };

/** GitHub silently renames anything else, so it is refused instead. */
const NAME = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;

/** A message that is safe to show the user. */
export class NewRepositoryError extends Error {}

/** The accounts with the app installed where this user could create a repository. */
export async function listOwners({ db, github, app }: NewRepositoryDeps, userId: string): Promise<Owner[]> {
  const [user] = await db.select({ login: users.login }).from(users).where(eq(users.id, userId));
  const token = await getUserToken(db, userId, github);
  try {
    // Another person's account can be visible as a collaborator, but nothing can be created there.
    return (await app.listOwners(token))
      .filter((owner) => owner.organization || owner.login.toLowerCase() === user.login.toLowerCase())
      .sort((a, b) => Number(a.organization) - Number(b.organization) || a.login.localeCompare(b.login));
  } catch (error) {
    if (error instanceof GitHubAuthError) await deleteUserTokens(db, userId);
    throw error;
  }
}

/** Creates the repository on GitHub, then a project on a new branch of it. */
export async function createRepositoryProject(
  deps: NewRepositoryDeps,
  userId: string,
  input: NewRepository & { owner: string },
) {
  const { owner: login, ...repository } = input;
  if (!NAME.test(repository.name)) {
    throw new NewRepositoryError("Use letters, numbers, dots, dashes and underscores in the name, at most 100.");
  }
  // The list is the access check: never trust an account named by the browser.
  const owner = (await listOwners(deps, userId)).find((o) => o.login === login);
  if (!owner?.canCreate) throw new NewRepositoryError("Plenum cannot create repositories for that account.");

  let created;
  try {
    created = await deps.app.createRepository(await getUserToken(deps.db, userId, deps.github), owner, repository);
  } catch (error) {
    if (!(error instanceof GitHubRequestError)) throw error;
    throw new NewRepositoryError(error.message);
  }
  try {
    return await createProject(deps, userId, { repositoryId: created.id });
  } catch (error) {
    console.error("Project for a new repository failed:", error instanceof Error ? error.message : error);
    throw new NewRepositoryError(
      `${created.fullName} was created on GitHub, but the project could not be set up. Do not create it again: ` +
        "reload this page and pick it under Existing repository. If it is not listed, add it to the GitHub App installation.",
    );
  }
}
