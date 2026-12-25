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
import { runChecks } from "@/lib/server/health";
import { availableUpdate, upgradeSteps, VERSION } from "@/lib/updates";

import { Invite } from "./invite";
import { Members } from "./members";

export const dynamic = "force-dynamic";
export const metadata = { title: "Server" };

const MARK = { ok: "✓", warning: "⚠", failed: "✕" };

const size = (bytes: number) =>
  bytes < 1024 ** 3 ? `${Math.round(bytes / 1024 ** 2)} MB` : `${(bytes / 1024 ** 3).toFixed(1)} GB`;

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
  const { check, freed, member } = await searchParams;
  const db = getDb();
  const [checks, checkouts, disk, people, invited, update, members] = await Promise.all([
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
  ]);

  return (
    <>
      <AppHeader current="/settings" login={user.login} />
      <Page title="Server" intro="The health of this installation and its disk. Only you, the owner, can see this page.">
        <Tabs label="Settings pages" current="/server" links={OWNER_PAGES} />
        {update ? (
          <Card className="border-warning space-y-3 text-sm">
            <h2 id="update" className="font-semibold">Plenum {update.version} is available</h2>
            <p className="text-muted-foreground">You run {VERSION}. Back up first.</p>
            <p>{upgradeSteps(update.version)}</p>
            <p className="text-muted-foreground">Going back means restoring that backup: an older version cannot use the upgraded database.</p>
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
          {checks && (
            <ul className="space-y-2 text-sm">
              {checks.map((c) => (
                <li key={c.name} className={c.state === "failed" ? "text-destructive" : ""}>
                  <span className="font-medium">{MARK[c.state]} {c.name}</span>
                  <span className="sr-only">: {c.state}</span>
                  <span className="text-muted-foreground block break-words">{c.detail}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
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
      </Page>
    </>
  );
}
