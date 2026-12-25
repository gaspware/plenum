import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { ReauthRequiredError } from "@/lib/auth/tokens";
import { withForge } from "@/lib/forges";
import { FORGE_NAMES, isOtherForge, type ForgeId } from "@/lib/forges/config";
import { addHook } from "@/lib/forges/hooks";
import { github, GitHubAuthError } from "@/lib/github";
import { githubApp, GitHubConfigError } from "@/lib/github-app";
import { newProjectKind } from "@/lib/projects/kind";
import { createRepositoryProject, NewRepositoryError } from "@/lib/projects/new-repository";
import { moveChat } from "@/lib/quick-chat";

/** Creates a repository on GitHub and a project for it. */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  const body = await request.json().catch(() => null);
  const forge: ForgeId = isOtherForge(body?.forge) ? body.forge : "github";
  const name = FORGE_NAMES[forge];
  const input = {
    forge,
    owner: String(body?.owner ?? ""),
    name: String(body?.name ?? "").trim(),
    description: String(body?.description ?? "").trim().slice(0, 350),
    private: body?.private !== false,
    template: String(body?.template ?? ""),
    kind: newProjectKind(body?.kind),
  };
  try {
    const deps = withForge({ db: getDb(), github, app: githubApp }, forge, user.id);
    const project = await createRepositoryProject(deps, user.id, input);
    addHook(getDb(), project);
    const conversationId = body?.chat
      ? await moveChat(getDb(), user.id, String(body.chat), project.id).catch(() => undefined)
      : undefined;
    return NextResponse.json({ projectId: project.id, conversationId });
  } catch (error) {
    let message = `The request to ${name} failed. Check whether the repository was created before you try again.`;
    if (error instanceof NewRepositoryError || error instanceof GitHubConfigError) message = error.message;
    else if (error instanceof ReauthRequiredError || error instanceof GitHubAuthError) message = isOtherForge(forge) ? new ReauthRequiredError(forge).message : "Sign in with GitHub again.";
    else console.error("Repository creation failed:", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
