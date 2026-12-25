import { notFound, redirect } from "next/navigation";

import { msg } from "@/lib/i18n";
import { getT } from "@/lib/i18n/server";
import { AppHeader } from "@/components/app-header";
import { Page } from "@/components/page";
import { getDb } from "@/db";
import { findOwnProject } from "@/lib/agents/project";
import { getCurrentUser } from "@/lib/auth/current-user";
import { listSchedules } from "@/lib/schedules";

import { Schedules } from "./schedules";

export const dynamic = "force-dynamic";
export const generateMetadata = async () => ({ title: (await getT())(msg("Schedules")) });

export default async function SchedulesPage({ params }: PageProps<"/projects/[id]/schedules">) {
  const tr = await getT();
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const db = getDb();
  const project = await findOwnProject(db, (await params).id, user.id);
  if (!project) notFound();
  return (
    <>
      <AppHeader login={user.login} />
      <Page
        title={tr("Scheduled tasks")} back={{ href: `/projects/${project.id}`, label: tr("Back to project") }}
        intro={tr("Work that agents do on their own in {repository}. Each run starts on a new branch from {baseBranch}.", { repository: project.repository, baseBranch: project.baseBranch })}
      >
        <Schedules projectId={project.id} baseBranch={project.baseBranch} initial={await listSchedules(db, project.id)} />
      </Page>
    </>
  );
}
