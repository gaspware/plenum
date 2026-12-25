import Link from "next/link";
import { msg } from "@/lib/i18n";
import { redirect } from "next/navigation";

import { T } from "@/lib/i18n/client";
import { getT } from "@/lib/i18n/server";
import { AppHeader } from "@/components/app-header";
import { LocalTime } from "@/components/local-time";
import { Card, field, homeTabs, Page, Tabs } from "@/components/page";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { discoverModels } from "@/lib/agents/discovery";
import { getCurrentUser } from "@/lib/auth/current-user";
import { listInbox } from "@/lib/inbox";
import { listChats } from "@/lib/quick-chat";

export const dynamic = "force-dynamic";
export const generateMetadata = async () => ({ title: (await getT())(msg("Quick chat")) });

export default async function QuickChats() {
  const tr = await getT();
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const db = getDb();
  const [providers, chats, inbox] = await Promise.all([
    discoverModels(db, user.id), listChats(db, user.id), listInbox(db, user.id),
  ]);
  const models = providers.flatMap(({ provider, result }) =>
    result.ok ? result.models.map((model) => `${provider}|${model}`) : []);
  // The model of the last chat is the likely next one.
  const last = chats[0] && `${chats[0].provider}|${chats[0].model}`;
  return (
    <>
      <AppHeader current="/" login={user.login} />
      <Page title={tr("Quick chat")} intro={tr("Ask or plan without a repository. You can move a chat into a project later.")}>
        <Tabs label={tr("Your work")} current="/chat" links={homeTabs(tr, inbox.length)} />
        {models.length ? (
          <Card>
            <form method="post" action="/api/quick" className="flex flex-wrap items-end gap-3">
              <label className="min-w-0 flex-1 text-sm">
                <T k="Model" />
                <select name="model" defaultValue={last && models.includes(last) ? last : models[0]} className={field}>
                  {models.map((m) => <option key={m} value={m}>{m.replace("|", " / ")}</option>)}
                </select>
              </label>
              <Button type="submit"><T k="New chat" /></Button>
            </form>
          </Card>
        ) : (
          <Card className="text-sm"><T k="<0>Add a model key</0> to chat." c={[<Link key="0" className="underline" href="/settings" />]} /></Card>
        )}
        <ul className="space-y-3">
          {chats.map((chat) => (
            <li key={chat.id}>
              <Card className="text-sm">
                <Link className="font-semibold underline wrap-anywhere" href={`/chat/${chat.id}`}>{chat.title}</Link>
                <p className="text-muted-foreground"><LocalTime iso={chat.updatedAt.toISOString()} /></p>
              </Card>
            </li>
          ))}
        </ul>
      </Page>
    </>
  );
}
