import { notFound, redirect } from "next/navigation";

import { AppHeader } from "@/components/app-header";
import { LocalTime } from "@/components/local-time";
import { Alert, Card, field, Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { findOwnProject } from "@/lib/agents/project";
import { getCurrentUser } from "@/lib/auth/current-user";
import { appUrl } from "@/lib/config";
import { AUTO_PER_DAY, listKeys, listReports } from "@/lib/reports";

export const dynamic = "force-dynamic";
export const metadata = { title: "App reports" };

const code = "bg-muted overflow-x-auto rounded-md p-2 text-xs whitespace-pre-wrap break-all";

export default async function Reports({ params, searchParams }: PageProps<"/projects/[id]/reports">) {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const db = getDb();
  const project = await findOwnProject(db, (await params).id, user.id);
  if (!project) notFound();
  const { error } = await searchParams;
  const [keys, reports] = await Promise.all([listKeys(db, project.id), listReports(db, project.id)]);
  const action = `/api/projects/${project.id}/reports`;
  const endpoint = appUrl("/api/report").href;
  const agents = project.kind !== "terminal";
  const button = (name: string, id: string, children: string) => (
    <form method="post" action={action}>
      <input type="hidden" name="id" value={id} />
      <Button type="submit" name="action" value={name} size="sm" variant={name === "fix" ? "default" : "outline"}>{children}</Button>
    </form>
  );
  return (
    <>
      <AppHeader login={user.login} />
      <Page
        title={`${project.repository} reports`} back={{ href: `/projects/${project.id}`, label: "Back to project" }}
        intro="Errors from your live apps and bug reports from your testers."
      >
        {typeof error === "string" && <Alert>{error}</Alert>}
        <section className="space-y-3">
          <h2 className="font-semibold">Reports</h2>
          {reports.length === 0 && <p className="text-muted-foreground text-sm">Nothing has been reported.</p>}
          {reports.map((r) => (
            <Card key={r.id} className="space-y-2 text-sm">
              <p className="font-medium break-words">{r.kind === "bug" ? "Bug report" : "Error"}: {r.message}</p>
              <p className="text-muted-foreground break-all">
                {r.count === 1 ? "Once" : `${r.count} times`}, last <LocalTime iso={r.lastSeenAt.toISOString()} />
                {r.url && ` · ${r.url}`}
              </p>
              {(r.stack || r.logs || r.screenshot) && (
                <details>
                  <summary className="cursor-pointer">Details</summary>
                  <div className="mt-2 space-y-2">
                    {r.stack && <pre className={code}>{r.stack}</pre>}
                    {r.logs && <pre className={`${code} max-h-60`}>{r.logs}</pre>}
                    {/* eslint-disable-next-line @next/next/no-img-element -- private bytes, not for the optimizer */}
                    {r.screenshot && <img src={`${action}/${r.id}`} alt="Screenshot sent with the report" className="max-h-96 rounded-md border" />}
                  </div>
                </details>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {r.status === "new" && agents && button("fix", r.id, "Propose a fix")}
                {r.conversationId && <a className="underline" href={`/projects/${project.id}?conversation=${r.conversationId}`}>Open the task</a>}
                {button("dismiss", r.id, "Dismiss")}
              </div>
            </Card>
          ))}
        </section>
        <section className="space-y-3">
          <h2 className="font-semibold">Apps</h2>
          {keys.map((k) => (
            <Card key={k.id} className="space-y-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <p className="font-medium">{k.name}{k.autoFix && " · proposes fixes by itself"}</p>
                {button("revoke", k.id, "Revoke key")}
              </div>
              <details>
                <summary className="cursor-pointer">Add it to the app</summary>
                <div className="mt-2 space-y-2">
                  <p>Web page. Keep <code>data-button</code> for test builds only; without it, only errors are sent.</p>
                  <pre className={code}>{`<script src="${endpoint}/widget.js" data-key="${k.key}" data-button></script>`}</pre>
                  <p>PHP: save <a className="underline" href="/api/report/plenum.php">plenum.php</a> in the app, then:</p>
                  <pre className={code}>{`require __DIR__ . '/plenum.php';\nplenum_init('${endpoint}', '${k.key}');`}</pre>
                  <p>Anything else: POST JSON with <code>key</code>, <code>message</code> and optionally <code>stack</code>, <code>url</code>, <code>logs</code>, <code>screenshot</code> (base64) to <code>{endpoint}</code>.</p>
                </div>
              </details>
            </Card>
          ))}
          <form method="post" action={action} className="max-w-md space-y-2 text-sm">
            <label className="block">
              App name
              <input name="name" required maxLength={60} className={field} placeholder="Live website" />
            </label>
            {agents && (
              <label className="flex items-start gap-2">
                <input type="checkbox" name="autoFix" className="mt-1" />
                <span>
                  Propose a fix for each new error by itself, at most {AUTO_PER_DAY} a day. It uses your model key.
                  The agents only read the code, and nothing changes until you approve the plan.
                </span>
              </label>
            )}
            <Button type="submit" name="action" value="create" size="sm">Create key</Button>
          </form>
        </section>
      </Page>
    </>
  );
}
