import Link from "next/link";
import { redirect } from "next/navigation";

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
export const metadata = { title: "Quick chat" };

export default async function QuickChats() {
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
      <Page title="Quick chat" intro="Ask or plan without a repository. You can move a chat into a project later.">
        <Tabs label="Your work" current="/chat" links={homeTabs(inbox.length)} />
        {models.length ? (
          <Card>
            <form method="post" action="/api/quick" className="flex flex-wrap items-end gap-3">
              <label className="min-w-0 flex-1 text-sm">
                Model
                <select name="model" defaultValue={last && models.includes(last) ? last : models[0]} className={field}>
                  {models.map((m) => <option key={m} value={m}>{m.replace("|", " / ")}</option>)}
                </select>
              </label>
              <Button type="submit">New chat</Button>
            </form>
          </Card>
        ) : (
          <Card className="text-sm"><Link className="underline" href="/settings">Add a model key</Link> to chat.</Card>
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
