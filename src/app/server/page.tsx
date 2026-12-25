import { redirect } from "next/navigation";

import { AppHeader } from "@/components/app-header";
import { Alert, Card, OWNER_PAGES, Page, Tabs } from "@/components/page";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { approvedPeople, invitedPeople } from "@/lib/auth/access";
import { getOwner } from "@/lib/auth/current-user";
import { allowedLogins } from "@/lib/config";
import { FORGE_NAMES, type ForgeId } from "@/lib/forges/config";
import { freeSpace, listCheckouts, type Checkout } from "@/lib/server/disk";
import { listServerMembers } from "@/lib/members";
import { runChecks, type Check } from "@/lib/server/health";
import { getMaintenance, type Maintenance } from "@/lib/server/state";
import { canRedeploy, getUpdater, type Action as HostAction, type Updater } from "@/lib/server/updater";
import { availableUpdate, VERSION } from "@/lib/updates";

import { Invite } from "./invite";
import { Members } from "./members";

export const dynamic = "force-dynamic";
export const metadata = { title: "Server" };

const MARK = { ok: "✓", warning: "⚠", failed: "✕" };

const size = (bytes: number) =>
  bytes < 1024 ** 3 ? `${Math.round(bytes / 1024 ** 2)} MB` : `${(bytes / 1024 ** 3).toFixed(1)} GB`;

function CheckList({ checks }: { checks: Check[] }) {
  return (
    <ul className="space-y-2 text-sm">
      {checks.map((c) => (
        <li key={c.name} className={c.state === "failed" ? "text-destructive" : ""}>
          <span className="font-medium">{MARK[c.state]} {c.name}</span>
          <span className="sr-only">: {c.state}</span>
          <span className="text-muted-foreground block break-words">{c.detail}</span>
        </li>
      ))}
    </ul>
  );
}

const when = (at: string) => `${at.slice(0, 16).replace("T", " ")} UTC`;

function SelfCheck({ last }: { last: Maintenance["selfCheck"] }) {
  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="selfcheck" className="font-semibold">Self-check after update</h2>
        <form method="post" action="/api/server">
          <Button type="submit" size="sm" variant="outline" name="action" value="selfcheck">Run again</Button>
        </form>
      </div>
      <p className="text-muted-foreground text-sm">
        {last
          ? `Plenum ${last.version}, ${when(last.at)}. Sign-in is checked for setup and reachability only.`
          : "Runs by itself about a minute after an update."}
      </p>
      {last && <CheckList checks={last.checks} />}
    </Card>
  );
}

const DONE: Record<HostAction, string> = { backup: "Full backup", upgrade: "Upgrade", rollback: "Roll back" };

function Ask({ action, label, variant }: { action: HostAction | "redeploy"; label: string; variant?: "outline" | "destructive" }) {
  return (
    <form method="post" action="/api/server">
      <Button type="submit" size="sm" variant={variant} name="action" value={action}>{label}</Button>
    </form>
  );
}

function Upgrade({ updater, redeploys, asked, failed }: { updater: Updater; redeploys: boolean; asked?: string; failed: boolean }) {
  const { installed, upgrades, waiting, status } = updater;
  const busy = waiting || status?.state === "running";
  return (
    <Card className="space-y-3 text-sm">
      <h2 id="upgrade" className="font-semibold">Backup and upgrade</h2>
      {asked === "failed" && <Alert>Could not ask for that. Another request may be waiting.</Alert>}
      {asked === "redeploy" && <p role="status" className="rounded-md border p-2">Redeploy started. The self-check runs after it.</p>}
      {failed && status?.rollback && <Alert>The self-check failed after the upgrade. You can roll back below.</Alert>}
      {!installed && (
        <p className="text-muted-foreground">
          For a full backup from here, run <code>sudo plenum updater</code> on the server. See Full backup in the install guide.
        </p>
      )}
      {waiting && <p role="status">Waiting for the server to start. Reload to follow it.</p>}
      {status && !waiting && (
        <p role="status" className={status.state === "failed" ? "text-destructive break-words" : "break-words"}>
          {DONE[status.action]} {status.state}, {when(status.at)}. {status.message}
        </p>
      )}
      <div className="flex flex-wrap items-start gap-2">
        {installed && !busy && <Ask action="backup" label="Full backup" variant="outline" />}
        {upgrades && !busy && <Ask action="upgrade" label="Back up and upgrade" />}
        {redeploys && <Ask action="redeploy" label="Redeploy" />}
        {upgrades && !busy && status?.rollback && (
          <details>
            <summary className="text-muted-foreground cursor-pointer py-1 text-xs">Roll back to {status.rollback}</summary>
            <p className="my-2 text-xs">The database returns to how it was before the upgrade. What was done since is lost from it.</p>
            <Ask action="rollback" label={`Roll back to ${status.rollback}`} variant="destructive" />
          </details>
        )}
      </div>
    </Card>
  );
}

function Cleanup({ minFreeGb, log }: Pick<Maintenance, "minFreeGb" | "log">) {
  return (
    <Card className="space-y-3 text-sm">
      <h2 id="cleanup" className="font-semibold">Automatic cleanup</h2>
      <p className="text-muted-foreground">
        When less than this is free, Plenum removes dependencies and builds, then old Plenum images, then the files of tasks
        idle for three days. It skips running work and anything not pushed.
      </p>
      <form method="post" action="/api/server" className="flex flex-wrap items-center gap-2">
        <label htmlFor="minFreeGb">Keep free (GB, 0 is off)</label>
        <input id="minFreeGb" name="minFreeGb" type="number" min={0} max={10000} required defaultValue={minFreeGb}
          className="border-input w-24 rounded-md border bg-transparent px-2 py-1" />
        <Button type="submit" size="sm" name="action" value="limit">Save</Button>
      </form>
      {!log.length && <p className="text-muted-foreground">Nothing has been removed.</p>}
      {log.length > 0 && (
        <ul className="max-h-64 space-y-1 overflow-auto">
          {log.map((entry, i) => (
            <li key={i} className="break-words"><span className="text-muted-foreground">{when(entry.at)}</span> {entry.what}</li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Action({ id, action, label }: { id: string; action: "prune" | "remove"; label: string }) {
  return (
    <form method="post" action="/api/server">
      <input type="hidden" name="id" value={id} />
      <Button type="submit" size="sm" variant={action === "remove" ? "destructive" : "outline"} name="action" value={action}>
        {label}
      </Button>
    </form>
  );
}

function Row({ checkout }: { checkout: Checkout }) {
  const { id, kind, repository, task, bytes } = checkout;
  return (
    <li className="space-y-2 py-3 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="min-w-0 break-words">
          <span className="font-medium">{repository ?? "Left over"}</span>
          <span className="text-muted-foreground block text-xs">
            {kind === "main" ? "Main checkout" : kind === "task" ? task ?? "A task’s checkout" : "No project or task uses this."}
          </span>
        </p>
        <span className="tabular-nums">{size(bytes)}</span>
      </div>
      <div className="flex flex-wrap items-start gap-2">
        {kind !== "orphan" && <Action id={id} action="prune" label="Remove dependencies and builds" />}
        {kind !== "main" && (
          <details>
            <summary className="text-muted-foreground cursor-pointer py-1 text-xs">Delete files</summary>
            <p className="my-2 text-xs">Uncommitted and unpushed work in this checkout is lost. A task clones again when used.</p>
            <Action id={id} action="remove" label="Delete these files for good" />
          </details>
        )}
      </div>
    </li>
  );
}

export default async function Server({ searchParams }: PageProps<"/server">) {
  const user = await getOwner();
  if (!user) redirect("/");
  const { check, freed, member, asked } = await searchParams;
  const db = getDb();
  const [checks, checkouts, disk, people, invited, update, members, maintenance, updater] = await Promise.all([
    check !== undefined ? runChecks(db) : null,
    listCheckouts(db).catch((error: Error) => {
      console.error("Could not read disk usage:", error.message);
      return null;
    }),
    freeSpace(),
    approvedPeople(db, allowedLogins()),
    invitedPeople(db),
    availableUpdate(),
    listServerMembers(db),
    getMaintenance(),
    getUpdater(),
  ]);

  return (
    <>
      <AppHeader current="/settings" login={user.login} />
      <Page title="Server" intro="The health of this installation and its disk. Only you, the owner, can see this page.">
        <Tabs label="Settings pages" current="/server" links={OWNER_PAGES} />
        {update ? (
          <Card className="border-warning space-y-3 text-sm">
            <h2 id="update" className="font-semibold">Plenum {update.version} is available</h2>
            <p className="text-muted-foreground">You run {VERSION}. Back up first, then upgrade: see Backup and upgrade below.</p>
            {update.notes && <pre className="max-h-80 overflow-auto font-sans whitespace-pre-wrap">{update.notes}</pre>}
            <div className="flex flex-wrap items-center gap-3">
              <form method="post" action="/api/backups">
                <Button type="submit" size="sm" name="action" value="create">Back up now</Button>
              </form>
              <a className="underline" href={update.url} target="_blank" rel="noreferrer">Release notes</a>
            </div>
          </Card>
        ) : <p className="text-muted-foreground text-sm">Plenum {VERSION}</p>}
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-semibold">Health</h2>
            <Button asChild size="sm">
              {/* A plain link, so the checks run again. */}
              <a href="/server?check">Run checks</a>
            </Button>
          </div>
          {!checks && <p className="text-muted-foreground text-sm">Checks start a short-lived sandbox, which takes a few seconds.</p>}
          {checks && <CheckList checks={checks} />}
        </Card>
        <SelfCheck last={maintenance.selfCheck} />
        <Upgrade updater={updater} redeploys={canRedeploy()} asked={typeof asked === "string" ? asked : undefined}
          failed={maintenance.selfCheck?.checks.some((c) => c.state === "failed") ?? false} />
        <Invite />
        <Members members={members} result={typeof member === "string" ? member : undefined} />
        <Card className="space-y-2">
          <h2 className="font-semibold">People you let in</h2>
          <p className="text-muted-foreground text-sm">
            Removing someone signs them out and stops their scheduled runs and CI repairs. Logins in an{" "}
            <code>ALLOWED_…_LOGINS</code> variable are removed there instead.
          </p>
          {!people.length && !invited.length && <p className="text-muted-foreground text-sm">Nobody.</p>}
          <ul className="space-y-2">
            {people.map((person) => (
              <li key={`${person.provider}:${person.externalId}`}>
                <form method="post" action="/api/access" className="flex items-center justify-between gap-4 text-sm">
                  <span className="min-w-0 break-words">{person.login} <span className="text-muted-foreground">{FORGE_NAMES[person.provider as ForgeId]}</span></span>
                  <input type="hidden" name="provider" value={person.provider} />
                  <input type="hidden" name="externalId" value={person.externalId} />
                  <Button type="submit" size="sm" variant="destructive" name="action" value="revoke">Remove</Button>
                </form>
              </li>
            ))}
            {invited.map((person) => (
              <li key={person.id}>
                <form method="post" action="/api/access" className="flex items-center justify-between gap-4 text-sm">
                  <span className="min-w-0 break-words">{person.email ?? person.login} <span className="text-muted-foreground">invited</span></span>
                  <input type="hidden" name="userId" value={person.id} />
                  <Button type="submit" size="sm" variant="destructive">Remove</Button>
                </form>
              </li>
            ))}
          </ul>
        </Card>
        <Card className="space-y-2">
          <h2 id="disk" className="font-semibold">Disk usage</h2>
          <p className="text-sm">{size(disk.free)} free of {size(disk.total)}.</p>
          {freed === "done" && <p role="status" className="rounded-md border p-2 text-sm">Cleaned up.</p>}
          {freed === "failed" && <Alert>Could not clean up. A task may be running there.</Alert>}
          {!checkouts && (
            <p className="text-muted-foreground text-sm">
              Sizes are not available. Docker and the Docker proxy must be running. Redeploy to update the proxy.
            </p>
          )}
          {checkouts && !checkouts.length && <p className="text-muted-foreground text-sm">No checkouts yet.</p>}
          {checkouts && <ul className="divide-y">{checkouts.map((c) => <Row key={c.id} checkout={c} />)}</ul>}
        </Card>
        <Cleanup minFreeGb={maintenance.minFreeGb} log={maintenance.log} />
      </Page>
    </>
  );
}
