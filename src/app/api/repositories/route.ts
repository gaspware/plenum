import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { ReauthRequiredError } from "@/lib/auth/tokens";
import { github, GitHubAuthError } from "@/lib/github";
import { githubApp, GitHubConfigError } from "@/lib/github-app";
import { createRepositoryProject, NewRepositoryError } from "@/lib/projects/new-repository";

/** Creates a repository on GitHub and a project for it. */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  const body = await request.json().catch(() => null);
  const input = {
    owner: String(body?.owner ?? ""),
    name: String(body?.name ?? "").trim(),
    description: String(body?.description ?? "").trim().slice(0, 350),
    private: body?.private !== false,
  };
  try {
    const project = await createRepositoryProject({ db: getDb(), github, app: githubApp }, user.id, input);
    return NextResponse.json({ projectId: project.id });
  } catch (error) {
    let message = "The request to GitHub failed. Check whether the repository was created before you try again.";
    if (error instanceof NewRepositoryError || error instanceof GitHubConfigError) message = error.message;
    else if (error instanceof ReauthRequiredError || error instanceof GitHubAuthError) message = "Sign in with GitHub again.";
    else console.error("Repository creation failed:", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
