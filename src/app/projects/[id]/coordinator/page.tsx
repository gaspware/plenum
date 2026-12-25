import { notFound, redirect } from "next/navigation";

import { msg } from "@/lib/i18n";
import { getT } from "@/lib/i18n/server";
import { AppHeader } from "@/components/app-header";
import { Page } from "@/components/page";
import { getDb } from "@/db";
import { findOwnProject } from "@/lib/agents/project";
import { getCurrentUser } from "@/lib/auth/current-user";
import { getChat } from "@/lib/coordinator";

import { Coordinator } from "./chat";

export const dynamic = "force-dynamic";
export const generateMetadata = async () => ({ title: (await getT())(msg("Coordinator")) });

export default async function CoordinatorPage({ params }: PageProps<"/projects/[id]/coordinator">) {
  const tr = await getT();
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const db = getDb();
  const project = await findOwnProject(db, (await params).id, user.id);
  if (!project || project.kind === "terminal") notFound();
  return (
    <>
      <AppHeader login={user.login} />
      <Page
        title={tr("Coordinator")} back={{ href: `/projects/${project.id}`, label: tr("Back to project") }}
        intro={tr("Say what you want done. It starts tasks, each on its own branch, and they report back here.")}
      >
        <Coordinator projectId={project.id} initial={await getChat(db, project.id)} />
      </Page>
    </>
  );
}
