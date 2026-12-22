import { notFound, redirect } from "next/navigation";

import { getDb } from "@/db";
import { countModels, discoverModels } from "@/lib/agents/discovery";
import { findOwnProject } from "@/lib/agents/project";
import { getCurrentUser } from "@/lib/auth/current-user";
import { listConversations } from "@/lib/runs/conversations";

import { Workspace } from "./workspace";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: PageProps<"/projects/[id]">) {
  const user = await getCurrentUser();
  const project = user && (await findOwnProject(getDb(), (await params).id, user.id));
  return { title: project?.repository };
}

export default async function ProjectPage({ params, searchParams }: PageProps<"/projects/[id]">) {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const db = getDb();
  const project = await findOwnProject(db, (await params).id, user.id);
  if (!project) notFound();
  const conversations = await listConversations(db, project.id);
  const hasModels = countModels(await discoverModels(db, user.id)) > 0;
  const { conversation } = await searchParams;
  return (
    <Workspace
      key={project.id} projectId={project.id} repository={project.repository} branch={project.workingBranch}
      conversations={conversations} hasModels={hasModels} linked={typeof conversation === "string" ? conversation : undefined}
    />
  );
}
