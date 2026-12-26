import { redirect } from "next/navigation";

import { msg } from "@/lib/i18n";
import { T } from "@/lib/i18n/client";
import { getT } from "@/lib/i18n/server";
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
import { availableUpdate, upgradeSteps, VERSION } from "@/lib/updates";

import { Invite } from "./invite";
import { Members } from "./members";

export const dynamic = "force-dynamic";
export const generateMetadata = async () => ({ title: (await getT())(msg("Server")) });

const MARK = { ok: "✓", warning: "⚠", failed: "✕" };
const STATE: Record<Check["state"], string> = { ok: msg("ok"), warning: msg("warning"), failed: msg("failed") };

const size = (bytes: number) =>
  bytes < 1024 ** 3 ? `${Math.round(bytes / 1024 ** 2)} MB` : `${(bytes / 1024 ** 3).toFixed(1)} GB`;

function CheckList({ checks }: { checks: Check[] }) {
  return (
    <ul className="space-y-2 text-sm">
      {checks.map((c) => (
        <li key={c.name} className={c.state === "failed" ? "text-destructive" : ""}>
          <span className="font-medium">{MARK[c.state]} <T k={c.name} /></span>
          <span className="sr-only">: <T k={STATE[c.state]} /></span>
          <span className="text-muted-foreground block break-words"><T k={c.detail} /></span>
        </li>
      ))}
    </ul>
  );
}

const when = (at: string) => `${at.slice(0, 16).replace("T", " ")} UTC`;

async function SelfCheck({ last }: { last: Maintenance["selfCheck"] }) {
  const tr = await getT();
  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="selfcheck" className="font-semibold"><T k="Self-check after update" /></h2>
        <form method="post" action="/api/server">
          <Button type="submit" size="sm" variant="outline" name="action" value="selfcheck"><T k="Run again" /></Button>
        </form>
      </div>
      <p className="text-muted-foreground text-sm">
        {last
          ? tr("Plenum {version}, {a1}. Sign-in is checked for setup and reachability only.", { version: last.version, a1: when(last.at) })
          : <T k={"Runs by itself about a minute after an update."} />}
      </p>
      {last && <CheckList checks={last.checks} />}
    </Card>
  );
}

const DONE: Record<HostAction, string> = { backup: msg("Full backup"), upgrade: msg("Upgrade"), rollback: msg("Roll back") };

function Ask({ action, label, variant }: { action: HostAction | "redeploy"; label: string; variant?: "outline" | "destructive" }) {
  return (
    <form method="post" action="/api/server">
      <Button type="submit" size="sm" variant={variant} name="action" value={action}>{label}</Button>
    </form>
  );
}

async function Upgrade({ updater, redeploys, asked, failed }: { updater: Updater; redeploys: boolean; asked?: string; failed: boolean }) {
  const tr = await getT();
  const { installed, upgrades, waiting, status } = updater;
  const busy = waiting || status?.state === "running";
  return (
    <Card className="space-y-3 text-sm">
      <h2 id="upgrade" className="font-semibold"><T k="Backup and upgrade" /></h2>
      {asked === "failed" && <Alert><T k="Could not ask for that. Another request may be waiting." /></Alert>}
      {asked === "redeploy" && <p role="status" className="rounded-md border p-2"><T k="Redeploy started. The self-check runs after it." /></p>}
      {failed && status?.rollback && <Alert><T k="The self-check failed after the upgrade. You can roll back below." /></Alert>}
      {!installed && (
        <p className="text-muted-foreground">
          <T k="For a full backup from here, run <0>sudo plenum updater</0> on the server. See Full backup in the install guide." c={[<code key="0" />]} />
        </p>
      )}
      {waiting && <p role="status"><T k="Waiting for the server to start. Reload to follow it." /></p>}
      {status && !waiting && (
        <p role="status" className={status.state === "failed" ? "text-destructive break-words" : "break-words"}>
          {tr(DONE[status.action])} {tr(status.state)}, {when(status.at)}. {status.message}
        </p>
      )}
      <div className="flex flex-wrap items-start gap-2">
        {installed && !busy && <Ask action="backup" label={tr("Full backup")} variant="outline" />}
        {upgrades && !busy && <Ask action="upgrade" label={tr("Back up and upgrade")} />}
        {redeploys && <Ask action="redeploy" label={tr("Redeploy")} />}
        {upgrades && !busy && status?.rollback && (
          <details>
            <summary className="text-muted-foreground cursor-pointer py-1 text-xs"><T k="Roll back to {rollback}" v={{ rollback: status.rollback }} /></summary>
            <p className="my-2 text-xs"><T k="The database returns to how it was before the upgrade. What was done since is lost from it." /></p>
            <Ask action="rollback" label={tr("Roll back to {rollback}", { rollback: status.rollback })} variant="destructive" />
          </details>
        )}
      </div>
    </Card>
  );
}

function Cleanup({ minFreeGb, log }: Pick<Maintenance, "minFreeGb" | "log">) {
  return (
    <Card className="space-y-3 text-sm">
      <h2 id="cleanup" className="font-semibold"><T k="Automatic cleanup" /></h2>
      <p className="text-muted-foreground">
        <T k="When less than this is free, Plenum removes dependencies and builds, then old Plenum images, then the files of tasks idle for three days. It skips running work and anything not pushed." />
      </p>
      <form method="post" action="/api/server" className="flex flex-wrap items-center gap-2">
        <label htmlFor="minFreeGb"><T k="Keep free (GB, 0 is off)" /></label>
        <input id="minFreeGb" name="minFreeGb" type="number" min={0} max={10000} required defaultValue={minFreeGb}
          className="border-input w-24 rounded-md border bg-transparent px-2 py-1" />
        <Button type="submit" size="sm" name="action" value="limit"><T k="Save" /></Button>
      </form>
      {!log.length && <p className="text-muted-foreground"><T k="Nothing has been removed." /></p>}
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

async function Row({ checkout }: { checkout: Checkout }) {
  const tr = await getT();
  const { id, kind, repository, task, bytes } = checkout;
  return (
    <li className="space-y-2 py-3 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="min-w-0 break-words">
          <span className="font-medium">{repository ?? <T k={"Left over"} />}</span>
          <span className="text-muted-foreground block text-xs">
            {kind === "main" ? <T k={"Main checkout"} /> : kind === "task" ? task ?? <T k={"A task’s checkout"} /> : <T k={"No project or task uses this."} />}
          </span>
        </p>
        <span className="tabular-nums">{size(bytes)}</span>
      </div>
      <div className="flex flex-wrap items-start gap-2">
        {kind !== "orphan" && <Action id={id} action="prune" label={tr("Remove dependencies and builds")} />}
        {kind !== "main" && (
          <details>
            <summary className="text-muted-foreground cursor-pointer py-1 text-xs"><T k="Delete files" /></summary>
            <p className="my-2 text-xs"><T k="Uncommitted and unpushed work in this checkout is lost. A task clones again when used." /></p>
            <Action id={id} action="remove" label={tr("Delete these files for good")} />
          </details>
        )}
      </div>
    </li>
  );
}

export default async function Server({ searchParams }: PageProps<"/server">) {
  const tr = await getT();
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

  // The host's upgrade button, where there is one, does the steps itself.
  const steps = update && !updater.upgrades ? upgradeSteps(update.version) : null;

  return (
    <>
      <AppHeader current="/settings" login={user.login} />
      <Page title={tr("Server")} intro={tr("The health of this installation and its disk. Only you, the owner, can see this page.")}>
        <Tabs label={tr("Settings pages")} current="/server" links={OWNER_PAGES} />
        {update ? (
          <Card className="border-warning space-y-3 text-sm">
            <h2 id="update" className="font-semibold"><T k="Plenum {version} is available" v={{ version: update.version }} /></h2>
            <p className="text-muted-foreground"><T k="You run {VERSION}. Back up first." v={{ VERSION: VERSION }} /></p>
            <p>{steps ? <T k={steps.text} v={steps.values} /> : <T k="Then use Back up and upgrade below." />}</p>
            <p className="text-muted-foreground"><T k="Going back means restoring that backup: an older version cannot use the upgraded database." /></p>
            {update.notes && <pre className="max-h-80 overflow-auto font-sans whitespace-pre-wrap">{update.notes}</pre>}
            <div className="flex flex-wrap items-center gap-3">
              <form method="post" action="/api/backups">
                <Button type="submit" size="sm" name="action" value="create"><T k="Back up now" /></Button>
              </form>
              <a className="underline" href={update.url} target="_blank" rel="noreferrer"><T k="Release notes" /></a>
            </div>
          </Card>
        ) : <p className="text-muted-foreground text-sm"><T k="Plenum {VERSION}" v={{ VERSION: VERSION }} /></p>}
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-semibold"><T k="Health" /></h2>
            <Button asChild size="sm">
              {/* A plain link, so the checks run again. */}
              <a href="/server?check"><T k="Run checks" /></a>
            </Button>
          </div>
          {!checks && <p className="text-muted-foreground text-sm"><T k="Checks start a short-lived sandbox, which takes a few seconds." /></p>}
          {checks && <CheckList checks={checks} />}
        </Card>
        <SelfCheck last={maintenance.selfCheck} />
        <Upgrade updater={updater} redeploys={canRedeploy()} asked={typeof asked === "string" ? asked : undefined}
          failed={maintenance.selfCheck?.checks.some((c) => c.state === "failed") ?? false} />
        <Invite />
        <Members members={members} result={typeof member === "string" ? member : undefined} />
        <Card className="space-y-2">
          <h2 className="font-semibold"><T k="People you let in" /></h2>
          <p className="text-muted-foreground text-sm">
            <T k="Removing someone signs them out and stops their scheduled runs and CI repairs. Logins in an <0>ALLOWED_…_LOGINS</0> variable are removed there instead." c={[<code key="0" />]} />
          </p>
          {!people.length && !invited.length && <p className="text-muted-foreground text-sm"><T k="Nobody." /></p>}
          <ul className="space-y-2">
            {people.map((person) => (
              <li key={`${person.provider}:${person.externalId}`}>
                <form method="post" action="/api/access" className="flex items-center justify-between gap-4 text-sm">
                  <span className="min-w-0 break-words">{person.login} <span className="text-muted-foreground">{FORGE_NAMES[person.provider as ForgeId]}</span></span>
                  <input type="hidden" name="provider" value={person.provider} />
                  <input type="hidden" name="externalId" value={person.externalId} />
                  <Button type="submit" size="sm" variant="destructive" name="action" value="revoke"><T k="Remove" /></Button>
                </form>
              </li>
            ))}
            {invited.map((person) => (
              <li key={person.id}>
                <form method="post" action="/api/access" className="flex items-center justify-between gap-4 text-sm">
                  <span className="min-w-0 break-words">{person.email ?? person.login} <span className="text-muted-foreground"><T k="invited" /></span></span>
                  <input type="hidden" name="userId" value={person.id} />
                  <Button type="submit" size="sm" variant="destructive"><T k="Remove" /></Button>
                </form>
              </li>
            ))}
          </ul>
        </Card>
        <Card className="space-y-2">
          <h2 id="disk" className="font-semibold"><T k="Disk usage" /></h2>
          <p className="text-sm"><T k="{a0} free of {a1}." v={{ a0: size(disk.free), a1: size(disk.total) }} /></p>
          {freed === "done" && <p role="status" className="rounded-md border p-2 text-sm"><T k="Cleaned up." /></p>}
          {freed === "failed" && <Alert><T k="Could not clean up. A task may be running there." /></Alert>}
          {!checkouts && (
            <p className="text-muted-foreground text-sm">
              <T k="Sizes are not available. Docker and the Docker proxy must be running. Redeploy to update the proxy." />
            </p>
          )}
          {checkouts && !checkouts.length && <p className="text-muted-foreground text-sm"><T k="No checkouts yet." /></p>}
          {checkouts && <ul className="divide-y">{checkouts.map((c) => <Row key={c.id} checkout={c} />)}</ul>}
        </Card>
        <Cleanup minFreeGb={maintenance.minFreeGb} log={maintenance.log} />
      </Page>
    </>
  );
}
