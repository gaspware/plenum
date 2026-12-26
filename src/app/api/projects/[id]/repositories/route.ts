import { ReauthRequiredError } from "@/lib/auth/tokens";
import { ChangesError } from "@/lib/changes";
import { GitHubAuthError } from "@/lib/github";
import { GitHubConfigError, GitHubRequestError } from "@/lib/github-app";
import { listRepositories } from "@/lib/projects/create";
import { withForge } from "@/lib/forges";
import { addRepository, listProjectRepositories, removeRepository } from "@/lib/repositories";
import { holdProject, notifyIdle } from "@/lib/runs/engine";
import { ownProject } from "@/lib/runs/own-project";
import { github } from "@/lib/github";
import { githubApp } from "@/lib/github-app";
import { msg } from "@/lib/i18n";

type Context = RouteContext<"/api/projects/[id]/repositories">;

/** The folders and names, for the pickers; `?available` also what the owner could add. */
export async function GET(request: Request, { params }: Context) {
  const own = await ownProject((await params).id, "viewer");
  if (!own) return new Response("Not found", { status: 404 });
  const { db, user, project } = own;
  const repositories = (await listProjectRepositories(db, project.id))
    .map(({ id, repository, dir }) => ({ id, repository, dir }));
  if (!new URL(request.url).searchParams.has("available") || project.role !== "owner") {
    return Response.json({ repositories });
  }
  try {
    const found = await listRepositories(withForge({ db, github, app: githubApp }, project.forge, user.id), user.id);
    const taken = new Set([project.repository, ...repositories.map((r) => r.repository)]);
    return Response.json({
      repositories,
      available: found.filter((r) => !taken.has(r.fullName)).map(({ id, fullName }) => ({ id, fullName })),
    });
  } catch (error) {
    return refused(error);
  }
}

export async function POST(request: Request, { params }: Context) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null);
  if (!Number.isSafeInteger(body?.repositoryId)) return new Response("Invalid repository", { status: 400 });
  try {
    await addRepository(own.db, own.project, body.repositoryId);
    return new Response(null, { status: 204 });
  } catch (error) {
    return refused(error);
  }
}

export async function DELETE(request: Request, { params }: Context) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const id = new URL(request.url).searchParams.get("repository") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Invalid repository", { status: 400 });
  // Stops the project's runs: their folder is about to go.
  const release = await holdProject(own.project.id);
  try {
    await removeRepository(own.db, own.project, id);
    return new Response(null, { status: 204 });
  } finally {
    release();
    notifyIdle(own.project.id);
  }
}

function refused(error: unknown) {
  if (error instanceof ReauthRequiredError || error instanceof GitHubAuthError) {
    return new Response(msg("Sign in again."), { status: 401 });
  }
  if (error instanceof ChangesError || error instanceof GitHubRequestError) return new Response(error.message, { status: 409 });
  if (error instanceof GitHubConfigError) return new Response(error.message, { status: 500 });
  throw error;
}
