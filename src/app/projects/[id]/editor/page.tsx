import { notFound, redirect } from "next/navigation";

import { getT } from "@/lib/i18n/server";
import { getDb } from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { findConversation } from "@/lib/runs/engine";
import { checkoutOf } from "@/lib/workspaces";
import { findProject } from "@/lib/projects/sharing";

import { EditorWindow } from "./editor-window";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: PageProps<"/projects/[id]/editor">) {
  const user = await getCurrentUser();
  const project = user && (await findProject(getDb(), (await params).id, user.id, "editor"));
  return { title: project && (await getT())("Editor · {repository}", { repository: project.repository }) };
}

/** The editor in a window of its own. `?conversation=` picks a task's checkout, as in the panels. */
export default async function EditorPage({ params, searchParams }: PageProps<"/projects/[id]/editor">) {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const db = getDb();
  const project = await findProject(db, (await params).id, user.id, "editor");
  if (!project) notFound();
  const { conversation } = await searchParams;
  const scope = typeof conversation === "string" ? conversation : "";
  const task = scope ? await findConversation(db, project.id, scope) : null;
  if (scope && !task) notFound();
  const checkout = await checkoutOf(db, project, task?.workspaceId).catch(() => notFound());
  return (
    <EditorWindow
      key={`${project.id}:${scope}`} projectId={project.id} scope={scope}
      repository={project.repository} branch={checkout.workingBranch}
    />
  );
}
