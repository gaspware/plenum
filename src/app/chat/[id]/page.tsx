import Link from "next/link";
import { msg } from "@/lib/i18n";
import { notFound, redirect } from "next/navigation";

import { T } from "@/lib/i18n/client";
import { getT } from "@/lib/i18n/server";
import { AppHeader } from "@/components/app-header";
import { Card, field, Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { listProjects } from "@/lib/projects/create";
import { findChat } from "@/lib/quick-chat";

import { Chat } from "./chat";

export const dynamic = "force-dynamic";
export const generateMetadata = async () => ({ title: (await getT())(msg("Quick chat")) });

export default async function QuickChatPage({ params }: PageProps<"/chat/[id]">) {
  const tr = await getT();
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const db = getDb();
  const chat = await findChat(db, user.id, (await params).id);
  if (!chat) notFound();
  const projects = (await listProjects(db, user.id)).filter((p) => p.kind !== "terminal");
  const action = `/api/quick/${chat.id}/move`;
  return (
    <>
      <AppHeader current="/" login={user.login} />
      <Page title={chat.title} intro={`${chat.provider} / ${chat.model}`} back={{ href: "/chat", label: tr("Quick chat") }}>
        <Chat key={chat.id} id={chat.id} initial={chat.messages} />
        <Card className="space-y-3 text-sm">
          <h2 className="font-semibold"><T k="Turn this into work" /></h2>
          {projects.length > 0 && (
            <form method="post" action={action} className="flex flex-wrap items-end gap-3">
              <label className="min-w-0 flex-1">
                <T k="Continue in a project" />
                <select name="projectId" className={field}>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.repository}</option>)}
                </select>
              </label>
              <Button type="submit" variant="outline"><T k="Move" /></Button>
            </form>
          )}
          <p><Link className="underline" href={`/projects/new?chat=${chat.id}`}><T k="Create a new project from this chat" /></Link></p>
          <form method="post" action={action}>
            <Button type="submit" name="delete" value="1" variant="ghost" size="sm"><T k="Delete chat" /></Button>
          </form>
        </Card>
      </Page>
    </>
  );
}
