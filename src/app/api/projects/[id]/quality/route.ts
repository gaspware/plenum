import { eq } from "drizzle-orm";

import { projects } from "@/db/schema";
import { ReauthRequiredError } from "@/lib/auth/tokens";
import { GitHubAuthError } from "@/lib/github";
import { GitHubRequestError } from "@/lib/github-app";
import { checkPullRequest } from "@/lib/quality";
import { CHECKS, type Check, type QualityChecks } from "@/lib/quality/rules";
import { ownCheckout, ownProject } from "@/lib/runs/own-project";
import { Sandboxes } from "@/sandbox";
import { SandboxLimitError } from "@/sandbox/limit";
import { msg } from "@/lib/i18n";

type Context = RouteContext<"/api/projects/[id]/quality">;

/** Saves which checks run. */
export async function PUT(request: Request, { params }: Context) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null);
  const path = typeof body?.path === "string" ? body.path.trim().slice(0, 500) : "";
  const checks: QualityChecks = { ...(path && { path }) };
  for (const check of Object.keys(CHECKS) as Check[]) if (body?.[check] === true) checks[check] = true;
  await own.db.update(projects).set({ qualityChecks: checks }).where(eq(projects.id, own.project.id));
  return Response.json({});
}

/** Checks the pull request of the task's branch. */
export async function POST(request: Request, { params }: Context) {
  const own = await ownCheckout((await params).id, request);
  if (!own) return new Response("Not found", { status: 404 });
  const number = (await request.json().catch(() => null))?.number;
  if (!(Number.isSafeInteger(number) && number > 0)) return new Response("Invalid number", { status: 400 });
  try {
    return Response.json((await checkPullRequest(own.db, new Sandboxes(), own.project, number)) ?? {});
  } catch (error) {
    if (error instanceof SandboxLimitError) return new Response(error.message, { status: 503 });
    if (error instanceof ReauthRequiredError || error instanceof GitHubAuthError) {
      return new Response(msg("Sign in again."), { status: 401 });
    }
    if (error instanceof GitHubRequestError) return new Response(error.message, { status: 409 });
    throw error;
  }
}
