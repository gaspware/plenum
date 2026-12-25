import { Download, LoaderCircle } from "lucide-react";
import { browserT } from "@/lib/i18n";
import { redirect } from "next/navigation";

import { msg } from "@/lib/i18n";
import { T } from "@/lib/i18n/client";
import { getT } from "@/lib/i18n/server";
import { AppHeader } from "@/components/app-header";
import { LocalTime } from "@/components/local-time";
import { Alert, Card, field, OWNER_PAGES, Page, Tabs } from "@/components/page";
import { Button } from "@/components/ui/button";
import { getOwner } from "@/lib/auth/current-user";
import { CHECKED, getSettings, getState, listBackups, MAX_KEEP, type Backup } from "@/lib/backups";
import { currentJob } from "@/lib/backups/jobs";
import { getRemote } from "@/lib/backups/remote";

import { Refresh } from "./refresh";

export const dynamic = "force-dynamic";
export const generateMetadata = async () => ({ title: (await getT())(msg("Database backups")) });

const ERRORS: Record<string, string> = {
  busy: msg("A backup or test restore is already running. Try again when it has finished."),
  s3: msg("Enter an http or https endpoint, a bucket, an access key and its secret."),
  settings: browserT("Choose an hour, and keep between 1 and {MAX_KEEP} backups.", { MAX_KEEP: MAX_KEEP }),
};

const size = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

async function TestResult({ test }: { test: NonNullable<Backup["test"]> }) {
  const tr = await getT();
  const passed = !test.error && test.keyWorks !== false;
  return (
    <details className="text-sm">
      <summary className={`cursor-pointer font-medium ${passed ? "" : "text-destructive"}`}>
        {test.error ? <T k={"✕ Test restore failed"} /> : test.keyWorks === false ? <T k={"⚠ Restores, but the encryption key does not match"} /> : <T k={"✓ Test restore passed"} />}
        <span className="text-muted-foreground font-normal"> · <LocalTime iso={test.at} /></span>
      </summary>
      <div className="mt-2 space-y-2">
        {test.error && <p className="font-mono text-xs break-words">{tr(test.error)}</p>}
        {test.rows && (
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
            {CHECKED.filter(([table]) => table in test.rows!).map(([table, label]) => (
              <div key={table} className="contents">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="text-right tabular-nums">{test.rows![table].toLocaleString("en-US")}</dd>
              </div>
            ))}
          </dl>
        )}
        {test.keyWorks === true && <p><T k="The current encryption key opens the stored secrets." /></p>}
        {test.keyWorks === false && <p><T k="Restoring this needs the APP_ENCRYPTION_KEY that was in use when it was made." /></p>}
      </div>
    </details>
  );
}

export default async function Backups({ searchParams }: PageProps<"/backups">) {
  const tr = await getT();
  const user = await getOwner();
  if (!user) redirect("/");
  const { saved, deleted, error, s3 } = await searchParams;
  const remote = await getRemote();
  const job = currentJob();
  const [settings, state, backups] = await Promise.all([getSettings(), getState(), listBackups()]);
  const newest = backups[0];

  return (
    <>
      <AppHeader current="/settings" login={user.login} />
      <Page title={tr("Database backups")} intro={tr("Copies of projects, conversations, settings and history. Only you, the owner, can see this page.")}>
        <Tabs label={tr("Settings pages")} current="/backups" links={OWNER_PAGES} />
        {job && <Refresh />}
        {saved !== undefined && <p role="status" className="rounded-md border p-3 text-sm"><T k="Schedule saved." /></p>}
        {deleted !== undefined && <p role="status" className="rounded-md border p-3 text-sm"><T k="Backup deleted." /></p>}
        {typeof s3 === "string" && (
          <p role="status" className="rounded-md border p-3 text-sm">
            {s3 === "removed" ? <T k={"Off-server storage removed."} /> : <T k={"Storage saved. Back up now to try it."} />}
          </p>
        )}
        {typeof error === "string" && ERRORS[error] && <Alert>{tr(ERRORS[error])}</Alert>}
        {state.failure && (
          <Alert>
            <strong><T k="The last backup failed" /></strong> (<LocalTime iso={state.failure.at} />).
            <span className="mt-1 block font-mono text-xs break-words">{state.failure.message}</span>
          </Alert>
        )}

        <Card className="border-warning space-y-2 text-sm">
          <h2 className="font-semibold"><T k="A backup alone is not enough" /></h2>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <strong><T k="Keep <0>APP_ENCRYPTION_KEY</0> somewhere else" c={[<code key="0" className="break-all" />]} /></strong><T k=", such as a password manager (on Coolify it is <0>SERVICE_REALBASE64_32_ENCRYPTION</0>). It is never in a backup, and without it the stored keys, tokens and variables cannot be read." c={[<code key="0" className="break-all" />]} />
            </li>
            <li><T k="<0>Sandbox files are not included.</0> Uncommitted work is lost with the server, so commit and push what matters." c={[<strong key="0" />]} /></li>
            <li>
              {remote ? <T k={"New backups are also copied to your storage."} />
                : <T k={"Backups are stored on this server. Set up off-server storage below, or download copies, to survive losing it."} />}
            </li>
          </ul>
        </Card>

        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm">
              {newest ? <><T k="Latest backup" />{" "}<LocalTime iso={newest.createdAt} /></> : <T k={"No backups yet."} />}
            </p>
            <form method="post" action="/api/backups">
              <Button type="submit" name="action" value="create" disabled={job !== null}><T k="Back up now" /></Button>
            </form>
          </div>
          {job && (
            <p role="status" className="flex items-center gap-2 text-sm">
              <LoaderCircle aria-hidden className="size-4 animate-spin" />
              {job.kind === "backup" ? <T k={"Backing up…"} /> : <T k={"Restoring into a temporary database…"} />}
            </p>
          )}
        </Card>

        {backups.length > 0 && (
          <Card>
            <h2 className="font-semibold"><T k="Backups" /></h2>
            <p className="text-muted-foreground text-sm">
              <T k="A test restore loads a backup into a temporary database, checks it and removes it. Live data is not touched." />
            </p>
            <ul className="mt-2 divide-y">
              {backups.map((backup) => (
                <li key={backup.name} className="space-y-2 py-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <p className="min-w-0 grow text-sm">
                      <span className="font-medium"><LocalTime iso={backup.createdAt} /></span>
                      <span className="text-muted-foreground block text-xs">
                        {size(backup.bytes)} · {backup.trigger === "scheduled" ? <T k={"scheduled"} /> : <T k={"made by hand"} />}
                        {backup.remote && !backup.remote.error && <T k={" · copied off the server"} />}
                      </span>
                      {backup.remote?.error && <span className="text-destructive block text-xs">{tr(backup.remote.error)}</span>}
                    </p>
                    <div className="flex gap-2">
                      <form method="post" action={`/api/backups/${backup.name}`}>
                        <Button type="submit" variant="outline" size="sm" name="action" value="test" disabled={job !== null}>
                          <T k="Test restore" />
                        </Button>
                      </form>
                      <Button asChild variant="outline" size="sm">
                        <a href={`/api/backups/${backup.name}`} download aria-label={tr("Download {name}", { name: backup.name })}><Download />{" "}<T k="Download" /></a>
                      </Button>
                    </div>
                  </div>
                  {backup.test && <TestResult test={backup.test} />}
                  <details className="text-sm">
                    <summary className="text-muted-foreground cursor-pointer text-xs"><T k="Delete" /></summary>
                    <form method="post" action={`/api/backups/${backup.name}`} className="mt-2">
                      <Button type="submit" variant="destructive" size="sm" name="action" value="delete" disabled={job !== null}>
                        <T k="Delete this backup for good" />
                      </Button>
                    </form>
                  </details>
                </li>
              ))}
            </ul>
          </Card>
        )}

        <Card>
          <form method="post" action="/api/backups" className="space-y-3">
            <h2 className="font-semibold"><T k="Schedule" /></h2>
            <label className="flex items-center gap-3 text-sm">
              <input type="checkbox" name="daily" defaultChecked={settings.daily} className="size-4" />
              <T k="Back up every day" />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm">
                <T k="Time (UTC)" />
                <select name="hour" defaultValue={settings.hour} className={field}>
                  {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}
                </select>
              </label>
              <label className="text-sm">
                <T k="Scheduled backups to keep" />
                <input type="number" name="keep" min={1} max={MAX_KEEP} required defaultValue={settings.keep} className={field} />
              </label>
            </div>
            <p className="text-muted-foreground text-xs"><T k="Backups made by hand are kept until you delete them." /></p>
            <Button type="submit" name="action" value="settings"><T k="Save schedule" /></Button>
          </form>
        </Card>

        <Card>
          <form method="post" action="/api/backups" className="space-y-3">
            <h2 className="font-semibold"><T k="Off-server storage" /></h2>
            <p className="text-muted-foreground text-sm">
              <T k="Any S3-compatible storage, such as AWS S3, Cloudflare R2 or MinIO. Scheduled copies are removed there when they are removed here." />
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {([
                ["endpoint", tr("Endpoint URL"), "https://s3.eu-central-1.amazonaws.com", true],
                ["region", tr("Region"), "us-east-1", false],
                ["bucket", tr("Bucket"), "", true],
                ["prefix", tr("Folder in the bucket (optional)"), "plenum", false],
                ["accessKeyId", tr("Access key ID"), "", true],
              ] as const).map(([name, label, placeholder, required]) => (
                <label key={name} className="text-sm">
                  {label}
                  <input name={name} required={required} placeholder={placeholder} defaultValue={remote?.[name]} autoComplete="off" className={field} />
                </label>
              ))}
              <label className="text-sm">
                {remote ? <T k={"Secret access key (blank keeps the saved one)"} /> : <T k={"Secret access key"} />}
                <input type="password" name="secretAccessKey" required={!remote} autoComplete="off" className={field} />
              </label>
            </div>
            <div className="flex gap-2">
              <Button type="submit" name="action" value="s3"><T k="Save storage" /></Button>
              {remote && <Button type="submit" variant="outline" name="action" value="s3-remove"><T k="Remove" /></Button>}
            </div>
          </form>
        </Card>

        <Card>
          <details className="text-sm">
            <summary className="cursor-pointer font-semibold"><T k="Restore over the live database" /></summary>
            <div className="mt-3 space-y-2">
              <p>
                <T k="This replaces everything, so it is done on the server and not with a button. Test restore the file first. Find the containers with <0>docker ps</0>, then run, with the downloaded file in the current folder:" c={[<code key="0" />]} />
              </p>
              <pre className="bg-secondary overflow-x-auto rounded-md p-3 text-xs">{tr("docker stop <web-container>\ndocker exec <postgres-container> dropdb -U plenum --force plenum\ndocker exec <postgres-container> createdb -U plenum plenum\ndocker exec -i <postgres-container> pg_restore -U plenum -d plenum \\\n  --no-owner --exit-on-error < {a0}\ndocker start <web-container>", { a0: newest?.name ?? "plenum-YYYYMMDD-HHMMSS.dump" })}</pre>
              <p><T k="Everyone signs in again afterwards." /></p>
            </div>
          </details>
        </Card>
      </Page>
    </>
  );
}
