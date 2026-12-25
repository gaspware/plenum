import { notFound, redirect } from "next/navigation";

import { msg } from "@/lib/i18n";
import { T } from "@/lib/i18n/client";
import { getT } from "@/lib/i18n/server";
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
export const generateMetadata = async () => ({ title: (await getT())(msg("App reports")) });

const code = "bg-muted overflow-x-auto rounded-md p-2 text-xs whitespace-pre-wrap break-all";

export default async function Reports({ params, searchParams }: PageProps<"/projects/[id]/reports">) {
  const tr = await getT();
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
        title={tr("{repository} reports", { repository: project.repository })} back={{ href: `/projects/${project.id}`, label: tr("Back to project") }}
        intro={tr("Errors from your live apps and bug reports from your testers.")}
      >
        {typeof error === "string" && <Alert>{tr(error)}</Alert>}
        <section className="space-y-3">
          <h2 className="font-semibold"><T k="Reports" /></h2>
          {reports.length === 0 && <p className="text-muted-foreground text-sm"><T k="Nothing has been reported." /></p>}
          {reports.map((r) => (
            <Card key={r.id} className="space-y-2 text-sm">
              <p className="font-medium break-words">{r.kind === "bug" ? <T k={"Bug report"} /> : <T k={"Error"} />}: {r.message}</p>
              <p className="text-muted-foreground break-all">
                <T k="{a0}, last <0/>{a1}" v={{ a0: r.count === 1 ? tr("Once") : tr("{count} times", { count: r.count }), a1: r.url && ` · ${r.url}` }} c={[<LocalTime key="0" iso={r.lastSeenAt.toISOString()} />]} />
              </p>
              {(r.stack || r.logs || r.screenshot) && (
                <details>
                  <summary className="cursor-pointer"><T k="Details" /></summary>
                  <div className="mt-2 space-y-2">
                    {r.stack && <pre className={code}>{r.stack}</pre>}
                    {r.logs && <pre className={`${code} max-h-60`}>{r.logs}</pre>}
                    {/* eslint-disable-next-line @next/next/no-img-element -- private bytes, not for the optimizer */}
                    {r.screenshot && <img src={`${action}/${r.id}`} alt={tr("Screenshot sent with the report")} className="max-h-96 rounded-md border" />}
                  </div>
                </details>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {r.status === "new" && agents && button("fix", r.id, tr("Propose a fix"))}
                {r.conversationId && <a className="underline" href={`/projects/${project.id}?conversation=${r.conversationId}`}><T k="Open the task" /></a>}
                {button("dismiss", r.id, tr("Dismiss"))}
              </div>
            </Card>
          ))}
        </section>
        <section className="space-y-3">
          <h2 className="font-semibold"><T k="Apps" /></h2>
          {keys.map((k) => (
            <Card key={k.id} className="space-y-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <p className="font-medium">{k.name}{k.autoFix && <T k={" · proposes fixes by itself"} />}</p>
                {button("revoke", k.id, tr("Revoke key"))}
              </div>
              <details>
                <summary className="cursor-pointer"><T k="Add it to the app" /></summary>
                <div className="mt-2 space-y-2">
                  <p><T k="Web page. Keep <0>data-button</0> for test builds only; without it, only errors are sent." c={[<code key="0" />]} /></p>
                  <pre className={code}>{tr("<script src=\"{endpoint}/widget.js\" data-key=\"{key}\" data-button></script>", { endpoint: endpoint, key: k.key })}</pre>
                  <p><T k="PHP: save <0>plenum.php</0> in the app, then:" c={[<a key="0" className="underline" href="/api/report/plenum.php" />]} /></p>
                  <pre className={code}>{tr("require __DIR__ . '/plenum.php';\nplenum_init('{endpoint}', '{key}');", { endpoint: endpoint, key: k.key })}</pre>
                  <p><T k="Anything else: POST JSON with <0>key</0>, <1>message</1> and optionally <2>stack</2>, <3>url</3>, <4>logs</4>, <5>screenshot</5> (base64) to <6>{endpoint}</6>." v={{ endpoint: endpoint }} c={[<code key="0" />, <code key="1" />, <code key="2" />, <code key="3" />, <code key="4" />, <code key="5" />, <code key="6" />]} /></p>
                </div>
              </details>
            </Card>
          ))}
          <form method="post" action={action} className="max-w-md space-y-2 text-sm">
            <label className="block">
              <T k="App name" />
              <input name="name" required maxLength={60} className={field} placeholder={tr("Live website")} />
            </label>
            {agents && (
              <label className="flex items-start gap-2">
                <input type="checkbox" name="autoFix" className="mt-1" />
                <span>
                  <T k="Propose a fix for each new error by itself, at most {AUTO_PER_DAY} a day. It uses your model key. The agents only read the code, and nothing changes until you approve the plan." v={{ AUTO_PER_DAY: AUTO_PER_DAY }} />
                </span>
              </label>
            )}
            <Button type="submit" name="action" value="create" size="sm"><T k="Create key" /></Button>
          </form>
        </section>
      </Page>
    </>
  );
}
