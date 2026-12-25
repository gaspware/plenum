import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { AppHeader } from "@/components/app-header";
import { Page } from "@/components/page";
import { Transcript } from "@/components/transcript";
import { getDb } from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { findProject } from "@/lib/projects/sharing";
import { listConversations, transcript } from "@/lib/runs/conversations";

export const dynamic = "force-dynamic";

/** What a viewer of a shared project sees: its conversations. */
export default async function ProjectView({ params, searchParams }: PageProps<"/projects/[id]/view">) {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const db = getDb();
  const project = await findProject(db, (await params).id, user.id, "viewer");
  if (!project) notFound();
  const conversations = await listConversations(db, project.id);
  const { conversation } = await searchParams;
  const open = conversations.find((c) => c.id === conversation);
  return (
    <>
      <AppHeader login={user.login} />
      <Page title={open?.title ?? project.repository} back={open
        ? { href: `/projects/${project.id}/view`, label: "All conversations" }
        : { href: "/", label: "Back to projects" }}
      >
        {open ? <Transcript events={await transcript(db, open.id)} /> : (
          <ul className="space-y-2 text-sm">
            {conversations.map((c) => (
              <li key={c.id}><Link className="underline" href={`/projects/${project.id}/view?conversation=${c.id}`}>{c.title}</Link></li>
            ))}
            {!conversations.length && <li className="text-muted-foreground">No conversations yet.</li>}
          </ul>
        )}
      </Page>
    </>
  );
}
