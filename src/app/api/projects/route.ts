import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { ReauthRequiredError } from "@/lib/auth/tokens";
import { appUrl } from "@/lib/config";
import { runSetup } from "@/lib/devcontainer";
import { withForge } from "@/lib/forges";
import { isOtherForge, type ForgeId } from "@/lib/forges/config";
import { addHook } from "@/lib/forges/hooks";
import { github, GitHubAuthError } from "@/lib/github";
import { githubApp, GitHubConfigError } from "@/lib/github-app";
import { createProject, ProjectError } from "@/lib/projects/create";
import { moveChat } from "@/lib/quick-chat";
import { newProjectKind } from "@/lib/projects/kind";

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  const form = await request.formData();
  const chosen = text(form, "forge");
  const forge: ForgeId = isOtherForge(chosen) ? chosen : "github";
  const input = {
    forge,
    repositoryId: Number(form.get("repositoryId")),
    branch: text(form, "branch"),
    // Ignored when an existing branch is picked.
    newBranch: text(form, "branch") ? "" : text(form, "newBranch"),
    from: text(form, "from"),
    kind: newProjectKind(form.get("kind")),
  };
  const chat = text(form, "chat");
  let created: string;
  try {
    const project = await createProject(withForge({ db: getDb(), github, app: githubApp }, forge, user.id), user.id, input);
    created = project.id;
    addHook(getDb(), project);
    void runSetup(getDb(), project.id);
    if (chat) {
      // The project exists either way; the chat stays where it was if it cannot be moved.
      const conversation = await moveChat(getDb(), user.id, chat, project.id).catch(() => null);
      if (conversation) return NextResponse.redirect(appUrl(`/projects/${project.id}?conversation=${conversation}`), 303);
    }
  } catch (error) {
    let code: string;
    if (error instanceof ProjectError) code = error.code;
    else if (error instanceof ReauthRequiredError || error instanceof GitHubAuthError) code = "reauth";
    else {
      console.error("Project creation failed:", error instanceof Error ? error.message : error);
      code = error instanceof GitHubConfigError ? "setup" : "github";
    }
    return NextResponse.redirect(appUrl(`/projects/new?forge=${forge}&error=${code}`), 303);
  }
  return NextResponse.redirect(appUrl(`/projects/${created}`), 303);
}
