import Link from "next/link";
import { redirect } from "next/navigation";

import { AppHeader } from "@/components/app-header";
import { LocalTime } from "@/components/local-time";
import { Card, homeTabs, Page, Tabs } from "@/components/page";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { listInbox } from "@/lib/inbox";

export const dynamic = "force-dynamic";
export const metadata = { title: "Inbox" };

export default async function Inbox() {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const items = await listInbox(getDb(), user.id);
  return (
    <>
      <AppHeader current="/" login={user.login} />
      <Page
        title="Inbox"
        action={items.length > 1 && (
          <form method="post" action="/api/inbox">
            {items.map((item) => <input key={item.key} type="hidden" name="key" value={item.key} />)}
            <Button type="submit" variant="outline" size="sm">Dismiss all</Button>
          </form>
        )}
      >
        <Tabs label="Your work" current="/inbox" links={homeTabs(items.length)} />
        {items.length === 0 && <Card className="text-sm">Nothing needs you.</Card>}
        <ul className="space-y-3">
          {items.map((item) => (
            <li key={item.key}>
              <Card className="flex items-start justify-between gap-3">
                <div className="min-w-0 text-sm">
                  <Link className="font-semibold underline" href={item.href}>{item.title}</Link>
                  <p className="text-muted-foreground wrap-anywhere">
                    {item.repository} · <LocalTime iso={item.at.toISOString()} />
                  </p>
                  {item.detail && <p className="wrap-anywhere">{item.detail}</p>}
                </div>
                <form method="post" action="/api/inbox">
                  <input type="hidden" name="key" value={item.key} />
                  <Button type="submit" variant="ghost" size="sm">Dismiss</Button>
                </form>
              </Card>
            </li>
          ))}
        </ul>
      </Page>
    </>
  );
}
