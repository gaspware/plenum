import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { getDb } from "@/db";
import { findOwnProject } from "@/lib/agents/project";
import { getCurrentUser } from "@/lib/auth/current-user";
import { listConversations } from "@/lib/runs/conversations";

import { Changes } from "./changes";
import { Chat } from "./chat";
import { CiFailures } from "./ci";
import { FileBrowser } from "./files";
import { Publish } from "./publish";
import { Terminal } from "./terminal";

export const dynamic = "force-dynamic";

export default async function Workspace({ params }: PageProps<"/projects/[id]">) {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const db = getDb();
  const project = await findOwnProject(db, (await params).id, user.id);
  if (!project) notFound();
  const conversations = await listConversations(db, project.id);
  return (
    <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-4 p-6">
      <header className="flex flex-wrap items-baseline gap-4">
        <h1 className="text-xl font-semibold">{project.repository}</h1>
        <span className="text-muted-foreground text-sm">{project.workingBranch}</span>
        <a className="ml-auto underline" href={`/projects/${project.id}/settings`}>Settings</a>
        <Link className="underline" href="/">Projects</Link>
      </header>
      <Changes projectId={project.id} />
      <Publish projectId={project.id} />
      <CiFailures projectId={project.id} />
      <div className="grid flex-1 gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <FileBrowser projectId={project.id} />
        <div className="flex min-w-0 flex-col gap-4">
          <Chat projectId={project.id} initialConversations={conversations} />
        </div>
      </div>
      <Terminal projectId={project.id} />
    </main>
  );
}
