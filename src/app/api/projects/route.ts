import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { ReauthRequiredError } from "@/lib/auth/tokens";
import { appUrl } from "@/lib/config";
import { github, GitHubAuthError } from "@/lib/github";
import { githubApp, GitHubConfigError } from "@/lib/github-app";
import { createProject, ProjectError } from "@/lib/projects/create";

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  const form = await request.formData();
  const input = {
    repositoryId: Number(form.get("repositoryId")),
    branch: text(form, "branch"),
    // Ignored when an existing branch is picked.
    newBranch: text(form, "branch") ? "" : text(form, "newBranch"),
    from: text(form, "from"),
  };
  try {
    await createProject({ db: getDb(), github, app: githubApp }, user.id, input);
  } catch (error) {
    let code: string;
    if (error instanceof ProjectError) code = error.code;
    else if (error instanceof ReauthRequiredError || error instanceof GitHubAuthError) code = "reauth";
    else {
      console.error("Project creation failed:", error instanceof Error ? error.message : error);
      code = error instanceof GitHubConfigError ? "setup" : "github";
    }
    return NextResponse.redirect(appUrl(`/projects/new?error=${code}`), 303);
  }
  return NextResponse.redirect(appUrl("/"), 303);
}
