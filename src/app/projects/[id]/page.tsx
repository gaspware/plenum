import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";

import { getDb } from "@/db";
import { countModels, discoverModels } from "@/lib/agents/discovery";
import { FORGE_NAMES, type ForgeId } from "@/lib/forges/config";
import { findOwnProject } from "@/lib/agents/project";
import { getCurrentUser } from "@/lib/auth/current-user";
import { listTasks } from "@/lib/tasks";
import { VIBE_COOKIE } from "@/lib/ui/vibe";
import { claudeConfig } from "@/sandbox/config";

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
  const tasks = await listTasks(db, project);
  const found = await discoverModels(db, user.id);
  const hasModels = countModels(found) > 0;
  const models = found.flatMap((p) => (p.result.ok ? p.result.models.map((model) => `${p.provider}/${model}`) : []));
  const { conversation } = await searchParams;
  const vibe = (await cookies()).get(VIBE_COOKIE)?.value === "1";
  return (
    <Workspace
      key={project.id} projectId={project.id} forge={FORGE_NAMES[project.forge as ForgeId]} repository={project.repository} branch={project.workingBranch}
      initialTasks={tasks} hasModels={hasModels} models={models} initialVibe={vibe} claudeEnabled={claudeConfig().enabled} claudeChat={claudeConfig().chat} linked={typeof conversation === "string" ? conversation : undefined}
    />
  );
}
