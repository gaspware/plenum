import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";

import { getDb } from "@/db";
import { countModels, discoverModels } from "@/lib/agents/discovery";
import { FORGE_NAMES, type ForgeId } from "@/lib/forges/config";
import { getCurrentUser } from "@/lib/auth/current-user";
import { listTasks } from "@/lib/tasks";
import { listInbox } from "@/lib/inbox";
import { stopsFor } from "@/lib/stop/state";
import { VIBE_COOKIE } from "@/lib/ui/vibe";
import { findProject } from "@/lib/projects/sharing";
import { claudeConfig, enabledAgents } from "@/sandbox/config";

import { Workspace } from "./workspace";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: PageProps<"/projects/[id]">) {
  const user = await getCurrentUser();
  const project = user && (await findProject(getDb(), (await params).id, user.id, "viewer"));
  return { title: project?.repository };
}

export default async function ProjectPage({ params, searchParams }: PageProps<"/projects/[id]">) {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const db = getDb();
  const project = await findProject(db, (await params).id, user.id, "viewer");
  if (!project) notFound();
  if (project.role === "viewer") redirect(`/projects/${project.id}/view`);
  const tasks = await listTasks(db, project);
  const found = await discoverModels(db, project.userId);
  const hasModels = countModels(found) > 0;
  const models = found.flatMap((p) => (p.result.ok ? p.result.models.map((model) => `${p.provider}/${model}`) : []));
  const { conversation, file } = await searchParams;
  const [stops, inbox] = await Promise.all([stopsFor(db, user.id), listInbox(db, user.id)]);
  const vibe = (await cookies()).get(VIBE_COOKIE)?.value === "1";
  return (
    <Workspace
      key={project.id} owner={project.role === "owner"} serverOwner={user.role === "owner"} waiting={inbox.length} stopped={stops.length > 0 ? { mine: stops.some((s) => s.id === user.id) } : undefined} projectId={project.id} forge={FORGE_NAMES[project.forge as ForgeId]} repository={project.repository} branch={project.workingBranch}
      initialTasks={tasks} hasModels={hasModels} models={models} initialVibe={vibe && project.kind !== "terminal"} terminalProject={project.kind === "terminal"} terminalAgents={project.role === "owner" ? enabledAgents() : []} networkAsk={project.role === "owner" && project.networkAsk} claudeChat={project.role === "owner" && claudeConfig().chat} linked={typeof conversation === "string" ? conversation : undefined} linkedFile={typeof file === "string" ? file : undefined}
    />
  );
}
