import { asc, eq } from "drizzle-orm";
import { msg } from "@/lib/i18n";
import Link from "next/link";
import { redirect } from "next/navigation";

import { T } from "@/lib/i18n/client";
import { getT } from "@/lib/i18n/server";
import { AppHeader } from "@/components/app-header";
import { Alert, Card, field, homeTabs, Page, Tabs } from "@/components/page";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { projects } from "@/db/schema";
import { BAD_ADDRESS, listApps } from "@/lib/apps";
import { latestRelease } from "@/lib/apps/release";
import { getCurrentUser } from "@/lib/auth/current-user";
import { listInbox } from "@/lib/inbox";

export const dynamic = "force-dynamic";
export const generateMetadata = async () => ({ title: (await getT())(msg("Apps")) });

const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

export default async function Apps({ searchParams }: PageProps<"/apps">) {
  const tr = await getT();
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const db = getDb();
  const [apps, owned, inbox, { problem }] = await Promise.all([
    listApps(db, user.id),
    db.select().from(projects).where(eq(projects.userId, user.id)).orderBy(asc(projects.repository)),
    listInbox(db, user.id),
    searchParams,
  ]);
  const releases = await Promise.all(apps.map((app) => latestRelease(db, user.id, app.project)));
  return (
    <>
      <AppHeader current="/" login={user.login} />
      <Page title={tr("Apps")} intro={tr("Your live apps, checked every 5 minutes from this server. It can’t report that Plenum itself is down.")}>
        <Tabs label={tr("Your work")} current="/apps" links={homeTabs(tr, inbox.length)} />
        {/* Only the one refusal the form can send back, not whatever a link says. */}
        {problem === BAD_ADDRESS && <Alert>{tr(BAD_ADDRESS)}</Alert>}
        {apps.map((app, i) => (
          <Card key={app.projectId} className="space-y-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="min-w-0 grow text-base font-semibold wrap-anywhere">{app.project.repository}</h2>
              <span className={app.down ? "text-destructive font-semibold" : "font-medium"}>
                {!app.lastCheckedAt ? <T k={"Not checked yet"} /> : app.down ? <T k={"Down"} /> : app.failures ? <T k={"Failing"} /> : <T k={"Up"} />}
              </span>
            </div>
            <a className="block underline wrap-anywhere" href={app.url} target="_blank" rel="noopener noreferrer">{app.url}</a>
            <p>
              <T k="Uptime, 7 days: {a0} · <0>Errors, 7 days: {errors}</0> · Latest release: {a2}" v={{ a0: app.uptime === null ? tr("no checks yet") : `${app.uptime.toFixed(app.uptime === 100 ? 0 : 1)}%`, errors: app.errors, a2: releases[i] ?? tr("none found") }} c={[<Link key="0" className="underline" href={`/projects/${app.projectId}/reports`} />]} />
            </p>
            {app.lastCheckedAt && <p className="text-muted-foreground"><T k="{lastStatus}, {a1} UTC" v={{ lastStatus: app.lastStatus, a1: when.format(app.lastCheckedAt) }} /></p>}
            <form method="post" action="/api/apps">
              <input type="hidden" name="project" value={app.projectId} />
              <Button type="submit" size="sm" variant="outline" name="remove" value="1"><T k="Stop checking" /></Button>
            </form>
          </Card>
        ))}
        {owned.length > 0 ? (
          <Card>
            <form method="post" action="/api/apps" className="flex flex-wrap items-end gap-2 text-sm">
              <label className="min-w-48 grow">
                <T k="Project" />
                <select name="project" required className={field}>
                  {owned.map((project) => <option key={project.id} value={project.id}>{project.repository}</option>)}
                </select>
              </label>
              <label className="min-w-48 grow">
                <T k="Live address (empty: taken from Coolify)" />
                <input name="url" type="url" maxLength={500} placeholder={tr("https://example.com")} className={field} />
              </label>
              <Button type="submit"><T k="Check this app" /></Button>
            </form>
          </Card>
        ) : <p className="text-sm"><T k="Add a project first." /></p>}
      </Page>
    </>
  );
}
