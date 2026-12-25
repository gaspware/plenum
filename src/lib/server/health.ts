/** Checks of what the operator sets up by hand, for the Server page. */
import { desc, sql } from "drizzle-orm";

import type { Db } from "@/db";
import { webhookDeliveries } from "@/db/schema";
import { emailConfigured } from "@/lib/alerts/email";
import { listBackups } from "@/lib/backups";
import { getRemote } from "@/lib/backups/remote";
import { Sandboxes } from "@/sandbox";

import { freeSpace } from "./disk";

export type Check = { name: string; state: "ok" | "warning" | "failed"; detail: string };

const GB = 1024 ** 3;
const DAY = 24 * 60 * 60_000;

export const ok = (detail: string): Omit<Check, "name"> => ({ state: "ok", detail });
export const warning = (detail: string): Omit<Check, "name"> => ({ state: "warning", detail });
export const failed = (detail: string): Omit<Check, "name"> => ({ state: "failed", detail });

/** A check that throws has failed. */
export async function check(name: string, work: () => Promise<Omit<Check, "name">>): Promise<Check> {
  try {
    return { name, ...await work() };
  } catch (error) {
    return { name, state: "failed", detail: (error as Error).message.slice(0, 300) };
  }
}

export const sandboxCheck = (sandboxes: Pick<Sandboxes, "checkFirewall">) =>
  check("Sandboxes and firewall", async () => await sandboxes.checkFirewall() === "blocked"
    ? ok("A sandbox starts, and it cannot reach this server.")
    : failed("A sandbox can reach this server. Install sandbox/firewall.sh on the host (see the README)."));

export async function runChecks(
  db: Db, sandboxes: Pick<Sandboxes, "checkFirewall"> = new Sandboxes(), env: Record<string, string | undefined> = process.env,
  now = Date.now(),
): Promise<Check[]> {
  return Promise.all([
    check("Database", async () => {
      await db.execute(sql`select 1`);
      return ok("Reachable.");
    }),
    sandboxCheck(sandboxes),
    check("Disk space", async () => {
      const { free, total } = await freeSpace();
      const detail = `${(free / GB).toFixed(1)} GB free of ${(total / GB).toFixed(0)} GB.`;
      return free < 5 * GB ? warning(detail) : ok(detail);
    }),
    check("GitHub App", async () => !env.GITHUB_APP_ID && !env.GITHUB_APP_CLIENT_ID
      ? warning("GitHub is not set up.")
      : env.GITHUB_APP_ID && env.GITHUB_APP_PRIVATE_KEY
      ? ok("App ID and private key are set.")
      : failed("Set GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY.")),
    check("GitHub webhooks", async () => {
      if (!env.GITHUB_APP_WEBHOOK_SECRET) return warning("No webhook secret is set, so CI repair and mentions are off.");
      const [last] = await db.select().from(webhookDeliveries).orderBy(desc(webhookDeliveries.createdAt)).limit(1);
      return last ? ok(`Last delivery ${last.createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC.`)
        : warning("Nothing has arrived yet. Check the webhook URL and secret in the GitHub App.");
    }),
    check("Database backups", async () => {
      const [newest] = await listBackups();
      if (!newest) return warning("No backup yet.");
      if (now - Date.parse(newest.createdAt) > 2 * DAY) return warning("The latest backup is more than two days old.");
      return await getRemote() ? ok("Recent, and copied off this server.") : warning("Recent, but only on this server.");
    }),
    check("Email alerts", async () => emailConfigured() ? ok("SMTP is set.") : warning("No SMTP_URL, so alerts are browser only.")),
  ]);
}
