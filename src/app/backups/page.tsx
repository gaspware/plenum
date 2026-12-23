import { Download, LoaderCircle } from "lucide-react";
import { redirect } from "next/navigation";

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
export const metadata = { title: "Database backups" };

const ERRORS: Record<string, string> = {
  busy: "A backup or test restore is already running. Try again when it has finished.",
  s3: "Enter an http or https endpoint, a bucket, an access key and its secret.",
  settings: `Choose an hour, and keep between 1 and ${MAX_KEEP} backups.`,
};

const size = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

function TestResult({ test }: { test: NonNullable<Backup["test"]> }) {
  const passed = !test.error && test.keyWorks !== false;
  return (
    <details className="text-sm">
      <summary className={`cursor-pointer font-medium ${passed ? "" : "text-destructive"}`}>
        {test.error ? "✕ Test restore failed" : test.keyWorks === false ? "⚠ Restores, but the encryption key does not match" : "✓ Test restore passed"}
        <span className="text-muted-foreground font-normal"> · <LocalTime iso={test.at} /></span>
      </summary>
      <div className="mt-2 space-y-2">
        {test.error && <p className="font-mono text-xs break-words">{test.error}</p>}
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
        {test.keyWorks === true && <p>The current encryption key opens the stored secrets.</p>}
        {test.keyWorks === false && <p>Restoring this needs the APP_ENCRYPTION_KEY that was in use when it was made.</p>}
      </div>
    </details>
  );
}

export default async function Backups({ searchParams }: PageProps<"/backups">) {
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
      <Page title="Database backups" intro="Copies of projects, conversations, settings and history. Only you, the owner, can see this page.">
        <Tabs label="Settings pages" current="/backups" links={OWNER_PAGES} />
        {job && <Refresh />}
        {saved !== undefined && <p role="status" className="rounded-md border p-3 text-sm">Schedule saved.</p>}
        {deleted !== undefined && <p role="status" className="rounded-md border p-3 text-sm">Backup deleted.</p>}
        {typeof s3 === "string" && (
          <p role="status" className="rounded-md border p-3 text-sm">
            {s3 === "removed" ? "Off-server storage removed." : "Storage saved. Back up now to try it."}
          </p>
        )}
        {typeof error === "string" && ERRORS[error] && <Alert>{ERRORS[error]}</Alert>}
        {state.failure && (
          <Alert>
            <strong>The last backup failed</strong> (<LocalTime iso={state.failure.at} />).
            <span className="mt-1 block font-mono text-xs break-words">{state.failure.message}</span>
          </Alert>
        )}

        <Card className="border-warning space-y-2 text-sm">
          <h2 className="font-semibold">A backup alone is not enough</h2>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <strong>Keep <code className="break-all">APP_ENCRYPTION_KEY</code> somewhere else</strong>, such as a password manager
              (on Coolify it is <code className="break-all">SERVICE_REALBASE64_32_ENCRYPTION</code>). It is never in a backup,
              and without it the stored keys, tokens and variables cannot be read.
            </li>
            <li><strong>Sandbox files are not included.</strong> Uncommitted work is lost with the server, so commit and push what matters.</li>
            <li>
              {remote ? "New backups are also copied to your storage."
                : "Backups are stored on this server. Set up off-server storage below, or download copies, to survive losing it."}
            </li>
          </ul>
        </Card>

        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm">
              {newest ? <>Latest backup <LocalTime iso={newest.createdAt} /></> : "No backups yet."}
            </p>
            <form method="post" action="/api/backups">
              <Button type="submit" name="action" value="create" disabled={job !== null}>Back up now</Button>
            </form>
          </div>
          {job && (
            <p role="status" className="flex items-center gap-2 text-sm">
              <LoaderCircle aria-hidden className="size-4 animate-spin" />
              {job.kind === "backup" ? "Backing up…" : "Restoring into a temporary database…"}
            </p>
          )}
        </Card>

        {backups.length > 0 && (
          <Card>
            <h2 className="font-semibold">Backups</h2>
            <p className="text-muted-foreground text-sm">
              A test restore loads a backup into a temporary database, checks it and removes it. Live data is not touched.
            </p>
            <ul className="mt-2 divide-y">
              {backups.map((backup) => (
                <li key={backup.name} className="space-y-2 py-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <p className="min-w-0 grow text-sm">
                      <span className="font-medium"><LocalTime iso={backup.createdAt} /></span>
                      <span className="text-muted-foreground block text-xs">
                        {size(backup.bytes)} · {backup.trigger === "scheduled" ? "scheduled" : "made by hand"}
                        {backup.remote && !backup.remote.error && " · copied off the server"}
                      </span>
                      {backup.remote?.error && <span className="text-destructive block text-xs">{backup.remote.error}</span>}
                    </p>
                    <div className="flex gap-2">
                      <form method="post" action={`/api/backups/${backup.name}`}>
                        <Button type="submit" variant="outline" size="sm" name="action" value="test" disabled={job !== null}>
                          Test restore
                        </Button>
                      </form>
                      <Button asChild variant="outline" size="sm">
                        <a href={`/api/backups/${backup.name}`} download aria-label={`Download ${backup.name}`}><Download /> Download</a>
                      </Button>
                    </div>
                  </div>
                  {backup.test && <TestResult test={backup.test} />}
                  <details className="text-sm">
                    <summary className="text-muted-foreground cursor-pointer text-xs">Delete</summary>
                    <form method="post" action={`/api/backups/${backup.name}`} className="mt-2">
                      <Button type="submit" variant="destructive" size="sm" name="action" value="delete" disabled={job !== null}>
                        Delete this backup for good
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
            <h2 className="font-semibold">Schedule</h2>
            <label className="flex items-center gap-3 text-sm">
              <input type="checkbox" name="daily" defaultChecked={settings.daily} className="size-4" />
              Back up every day
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm">
                Time (UTC)
                <select name="hour" defaultValue={settings.hour} className={field}>
                  {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}
                </select>
              </label>
              <label className="text-sm">
                Scheduled backups to keep
                <input type="number" name="keep" min={1} max={MAX_KEEP} required defaultValue={settings.keep} className={field} />
              </label>
            </div>
            <p className="text-muted-foreground text-xs">Backups made by hand are kept until you delete them.</p>
            <Button type="submit" name="action" value="settings">Save schedule</Button>
          </form>
        </Card>

        <Card>
          <form method="post" action="/api/backups" className="space-y-3">
            <h2 className="font-semibold">Off-server storage</h2>
            <p className="text-muted-foreground text-sm">
              Any S3-compatible storage, such as AWS S3, Cloudflare R2 or MinIO. Scheduled copies are removed there when they
              are removed here.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {([
                ["endpoint", "Endpoint URL", "https://s3.eu-central-1.amazonaws.com", true],
                ["region", "Region", "us-east-1", false],
                ["bucket", "Bucket", "", true],
                ["prefix", "Folder in the bucket (optional)", "plenum", false],
                ["accessKeyId", "Access key ID", "", true],
              ] as const).map(([name, label, placeholder, required]) => (
                <label key={name} className="text-sm">
                  {label}
                  <input name={name} required={required} placeholder={placeholder} defaultValue={remote?.[name]} autoComplete="off" className={field} />
                </label>
              ))}
              <label className="text-sm">
                {remote ? "Secret access key (blank keeps the saved one)" : "Secret access key"}
                <input type="password" name="secretAccessKey" required={!remote} autoComplete="off" className={field} />
              </label>
            </div>
            <div className="flex gap-2">
              <Button type="submit" name="action" value="s3">Save storage</Button>
              {remote && <Button type="submit" variant="outline" name="action" value="s3-remove">Remove</Button>}
            </div>
          </form>
        </Card>

        <Card>
          <details className="text-sm">
            <summary className="cursor-pointer font-semibold">Restore over the live database</summary>
            <div className="mt-3 space-y-2">
              <p>
                This replaces everything, so it is done on the server and not with a button. Test restore the file first.
                Find the containers with <code>docker ps</code>, then run, with the downloaded file in the current folder:
              </p>
              <pre className="bg-secondary overflow-x-auto rounded-md p-3 text-xs">{`docker stop <web-container>
docker exec <postgres-container> dropdb -U plenum --force plenum
docker exec <postgres-container> createdb -U plenum plenum
docker exec -i <postgres-container> pg_restore -U plenum -d plenum \\
  --no-owner --exit-on-error < ${newest?.name ?? "plenum-YYYYMMDD-HHMMSS.dump"}
docker start <web-container>`}</pre>
              <p>Everyone signs in again afterwards.</p>
            </div>
          </details>
        </Card>
      </Page>
    </>
  );
}
