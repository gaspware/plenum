import { notFound, redirect } from "next/navigation";

import { getDb } from "@/db";
import { findOwnProject } from "@/lib/agents/project";
import { getCurrentUser } from "@/lib/auth/current-user";
import { findConversation } from "@/lib/runs/engine";

import { Workspace } from "./workspace";

export const dynamic = "force-dynamic";

export default async function ProjectPage({ params }: PageProps<"/projects/[id]">) {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const db = getDb();
  const project = await findOwnProject(db, (await params).id, user.id);
  if (!project) notFound();
  const conversation = await findConversation(db, project.id);
  return (
    <Workspace
      key={project.id} projectId={project.id} repository={project.repository} branch={project.workingBranch}
      conversationId={conversation?.id}
    />
  );
}
