import { eq } from "drizzle-orm";

import { users } from "@/db/schema";
import { deleteUserTokens, getUserToken } from "@/lib/auth/tokens";
import { findForgeAccount } from "@/lib/forges/accounts";
import { FORGE_NAMES, type ForgeId, type OtherForge } from "@/lib/forges/config";
import { GitHubAuthError } from "@/lib/github";
import { GitHubRequestError, type NewRepository, type Owner, type RepositoryCreator } from "@/lib/github-app";
import { Sandboxes } from "@/sandbox";

import type { ProjectKind } from "@/db/schema";
import { createProject, type ProjectDeps } from "./create";
import { TEMPLATES } from "./templates";
import { msg } from "@/lib/i18n";

export type NewRepositoryDeps = ProjectDeps & {
  app: ProjectDeps["app"] & RepositoryCreator;
  files?: Pick<Sandboxes, "writeFile">;
};

/** GitHub silently renames anything else, so it is refused instead. */
const NAME = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;

/** A message that is safe to show the user. */
export class NewRepositoryError extends Error {}

/** The accounts with the app installed where this user could create a repository. */
export async function listOwners({ db, github, app }: NewRepositoryDeps, userId: string): Promise<Owner[]> {
  const { forge } = github as { forge?: OtherForge };
  const [user] = forge
    ? [await findForgeAccount(db, userId, forge)]
    : await db.select({ login: users.login }).from(users).where(eq(users.id, userId));
  const token = await getUserToken(db, userId, github);
  try {
    // Another person's account can be visible as a collaborator, but nothing can be created there.
    return (await app.listOwners(token))
      .filter((owner) => owner.organization || owner.login.toLowerCase() === user?.login.toLowerCase())
      .sort((a, b) => Number(a.organization) - Number(b.organization) || a.login.localeCompare(b.login));
  } catch (error) {
    if (error instanceof GitHubAuthError) await deleteUserTokens(db, userId, forge);
    throw error;
  }
}

/** Creates the repository on the forge, then a project on a new branch of it. */
export async function createRepositoryProject(
  deps: NewRepositoryDeps,
  userId: string,
  input: NewRepository & { owner: string; forge?: ForgeId; template?: string; kind?: ProjectKind },
) {
  const { owner: login, forge = "github", template, kind, ...repository } = input;
  const files = template ? TEMPLATES[template]?.files : {};
  if (!files) throw new NewRepositoryError(msg("That template does not exist."));
  if (!NAME.test(repository.name)) {
    throw new NewRepositoryError(msg("Use letters, numbers, dots, dashes and underscores in the name, at most 100."));
  }
  // The list is the access check: never trust an account named by the browser.
  const owner = (await listOwners(deps, userId)).find((o) => o.login === login);
  if (!owner?.canCreate) throw new NewRepositoryError(msg("Plenum cannot create repositories for that account."));

  let created;
  try {
    created = await deps.app.createRepository(await getUserToken(deps.db, userId, deps.github), owner, repository);
  } catch (error) {
    if (!(error instanceof GitHubRequestError)) throw error;
    throw new NewRepositoryError(error.message);
  }
  let project;
  try {
    project = await createProject(deps, userId, { forge, repositoryId: created.id, kind });
  } catch (error) {
    console.error("Project for a new repository failed:", error instanceof Error ? error.message : error);
    throw new NewRepositoryError(
      `${created.fullName} was created on ${FORGE_NAMES[forge]}, but the project could not be set up. Do not create it again: ` +
        "reload this page and pick it under Existing repository. If it is not listed, check that Plenum can access it.",
    );
  }
  const writer = deps.files ?? new Sandboxes();
  try {
    for (const [path, content] of Object.entries(files)) await writer.writeFile(project.id, path, content);
  } catch (error) {
    // The project works; only the starter files are missing.
    console.error("Template files were not written:", error instanceof Error ? error.message : error);
  }
  return project;
}
