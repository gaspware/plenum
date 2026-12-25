import { asc, eq } from "drizzle-orm";
import Link from "next/link";
import { redirect } from "next/navigation";

import { AppHeader } from "@/components/app-header";
import { Alert, Card, field, homeTabs, Page, Tabs } from "@/components/page";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { projects } from "@/db/schema";
import { listApps } from "@/lib/apps";
import { latestRelease } from "@/lib/apps/release";
import { getCurrentUser } from "@/lib/auth/current-user";
import { listInbox } from "@/lib/inbox";

export const dynamic = "force-dynamic";
export const metadata = { title: "Apps" };

const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

export default async function Apps({ searchParams }: PageProps<"/apps">) {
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
      <Page title="Apps" intro="Your live apps, checked every 5 minutes from this server. It can’t report that Plenum itself is down.">
        <Tabs label="Your work" current="/apps" links={homeTabs(inbox.length)} />
        {typeof problem === "string" && <Alert>{problem}</Alert>}
        {apps.map((app, i) => (
          <Card key={app.projectId} className="space-y-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="min-w-0 grow text-base font-semibold wrap-anywhere">{app.project.repository}</h2>
              <span className={app.down ? "text-destructive font-semibold" : "font-medium"}>
                {!app.lastCheckedAt ? "Not checked yet" : app.down ? "Down" : app.failures ? "Failing" : "Up"}
              </span>
            </div>
            <a className="block underline wrap-anywhere" href={app.url} target="_blank" rel="noopener noreferrer">{app.url}</a>
            <p>
              Uptime, 7 days: {app.uptime === null ? "no checks yet" : `${app.uptime.toFixed(app.uptime === 100 ? 0 : 1)}%`}
              {" · "}<Link className="underline" href={`/projects/${app.projectId}/reports`}>Errors, 7 days: {app.errors}</Link>
              {" · "}Latest release: {releases[i] ?? "none found"}
            </p>
            {app.lastCheckedAt && <p className="text-muted-foreground">{app.lastStatus}, {when.format(app.lastCheckedAt)} UTC</p>}
            <form method="post" action="/api/apps">
              <input type="hidden" name="project" value={app.projectId} />
              <Button type="submit" size="sm" variant="outline" name="remove" value="1">Stop checking</Button>
            </form>
          </Card>
        ))}
        {owned.length > 0 ? (
          <Card>
            <form method="post" action="/api/apps" className="flex flex-wrap items-end gap-2 text-sm">
              <label className="min-w-48 grow">
                Project
                <select name="project" required className={field}>
                  {owned.map((project) => <option key={project.id} value={project.id}>{project.repository}</option>)}
                </select>
              </label>
              <label className="min-w-48 grow">
                Live address (empty: taken from Coolify)
                <input name="url" type="url" maxLength={500} placeholder="https://example.com" className={field} />
              </label>
              <Button type="submit">Check this app</Button>
            </form>
          </Card>
        ) : <p className="text-sm">Add a project first.</p>}
      </Page>
    </>
  );
}
