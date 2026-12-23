import { notFound, redirect } from "next/navigation";

import { AppHeader } from "@/components/app-header";
import { Page } from "@/components/page";
import { getDb } from "@/db";
import { findOwnProject } from "@/lib/agents/project";
import { getCurrentUser } from "@/lib/auth/current-user";
import { listSchedules } from "@/lib/schedules";

import { Schedules } from "./schedules";

export const dynamic = "force-dynamic";
export const metadata = { title: "Schedules" };

export default async function SchedulesPage({ params }: PageProps<"/projects/[id]/schedules">) {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const db = getDb();
  const project = await findOwnProject(db, (await params).id, user.id);
  if (!project) notFound();
  return (
    <>
      <AppHeader login={user.login} />
      <Page
        title="Scheduled tasks" back={{ href: `/projects/${project.id}`, label: "Back to project" }}
        intro={`Work that agents do on their own in ${project.repository}. Each run starts on a new branch from ${project.baseBranch}.`}
      >
        <Schedules projectId={project.id} baseBranch={project.baseBranch} initial={await listSchedules(db, project.id)} />
      </Page>
    </>
  );
}
