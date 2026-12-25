import { redirect } from "next/navigation";

import { msg } from "@/lib/i18n";
import { getT } from "@/lib/i18n/server";
import { AppHeader } from "@/components/app-header";
import { Page } from "@/components/page";
import { getDb } from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { listProjects } from "@/lib/projects/create";
import { listSharedProjects } from "@/lib/projects/sharing";

import { Receive } from "./receive";

export const dynamic = "force-dynamic";
export const generateMetadata = async () => ({ title: (await getT())(msg("Shared with Plenum")) });

export default async function ReceivePage() {
  const tr = await getT();
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const db = getDb();
  const all = [...await listProjects(db, user.id), ...await listSharedProjects(db, user.id)];
  // Only where there is a chat to write in.
  const projects = all.filter((p) => p.kind !== "terminal" && !("role" in p && p.role === "viewer"))
    .map(({ id, repository }) => ({ id, repository }));
  return (
    <>
      <AppHeader current="/" login={user.login} />
      <Page title={tr("Add to a task")} intro={tr("Pick a project. What you shared goes into its message box, unsent.")} back={{ href: "/", label: tr("Projects") }}>
        <Receive projects={projects} />
      </Page>
    </>
  );
}
