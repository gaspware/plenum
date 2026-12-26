import Link from "next/link";
import { redirect } from "next/navigation";

import { AppHeader } from "@/components/app-header";
import { Card, homeTabs, Page, Tabs } from "@/components/page";
import { getDb } from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { msg } from "@/lib/i18n";
import { T } from "@/lib/i18n/client";
import { getT } from "@/lib/i18n/server";
import { summarize } from "@/lib/summary";

export const dynamic = "force-dynamic";
export const generateMetadata = async () => ({ title: (await getT())(msg("Summary")) });

const ENDED = { done: msg("Finished"), failed: msg("Failed"), stopped: msg("Stopped"), running: msg("Running") };

export default async function Summary() {
  const tr = await getT();
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const { work, needs, costUsd } = await summarize(getDb(), user.id);
  return (
    <>
      <AppHeader current="/" login={user.login} />
      <Page title={tr("Summary")} intro={tr("Last 24 hours")}>
        <Tabs label={tr("Your work")} current="/summary" links={homeTabs(tr, needs.length)} />
        <Card className="text-sm"><T k="Cost: ${cost}" v={{ cost: costUsd.toFixed(2) }} /></Card>
        <h2 className="text-lg font-semibold"><T k="Needs you" /></h2>
        {needs.length === 0 && <Card className="text-sm"><T k="Nothing needs you." /></Card>}
        <ul className="space-y-3">
          {needs.map((item) => (
            <li key={item.key}>
              <Card className="text-sm">
                <Link className="font-semibold underline" href={item.href}>{tr(item.title)}</Link>
                <p className="text-muted-foreground wrap-anywhere">{item.repository}</p>
              </Card>
            </li>
          ))}
        </ul>
        <h2 className="text-lg font-semibold"><T k="What was done" /></h2>
        {work.length === 0 && <Card className="text-sm"><T k="No runs." /></Card>}
        <ul className="space-y-3">
          {work.map((w) => (
            <li key={w.conversationId}>
              <Card className="text-sm">
                <Link className="font-semibold underline wrap-anywhere" href={`/projects/${w.projectId}?conversation=${w.conversationId}`}>
                  {w.title}
                </Link>
                <p className="text-muted-foreground wrap-anywhere">
                  {w.repository} · {tr(ENDED[w.status])} · ${w.costUsd.toFixed(2)}
                </p>
              </Card>
            </li>
          ))}
        </ul>
      </Page>
    </>
  );
}
