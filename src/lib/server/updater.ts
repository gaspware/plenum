/**
 * Asks the updater on the host (plenum.sh) for a backup, upgrade or roll back, through files beside the
 * backups. The app never gets more of Docker than that. On Coolify, redeploy is its deploy webhook.
 */
import { rename, stat, writeFile } from "node:fs/promises";

import { inDirectory, readJson } from "@/lib/backups";

export const ACTIONS = ["backup", "upgrade", "rollback"] as const;
export type Action = (typeof ACTIONS)[number];

export type Status = {
  action: Action;
  state: "running" | "done" | "failed";
  message: string;
  at: string;
  /** The release a roll back would return to, or empty. */
  rollback: string;
};

export type Updater = { installed: boolean; upgrades: boolean; waiting: boolean; status?: Status };

export async function getUpdater(): Promise<Updater> {
  const [ready, status, request] = await Promise.all([
    readJson<{ upgrade: boolean }>(inDirectory("updater.ready")),
    readJson<Status>(inDirectory("updater.status")),
    writtenRequest(),
  ]);
  return {
    installed: ready.upgrade !== undefined,
    upgrades: ready.upgrade === true,
    waiting: request,
    status: status.action ? status as Status : undefined,
  };
}

const writtenRequest = () => stat(inDirectory("updater.request")).then(() => true, () => false);

/** False when the host has no updater, or is already busy with a request. */
export async function requestUpdate(action: Action) {
  const { installed, upgrades, waiting } = await getUpdater();
  if (!installed || waiting || (action !== "backup" && !upgrades)) return false;
  // Renamed into place, so that the host never reads half a word.
  await writeFile(inDirectory("updater.tmp"), action, { mode: 0o600 });
  await rename(inDirectory("updater.tmp"), inDirectory("updater.request"));
  return true;
}

export const canRedeploy = (env: Record<string, string | undefined> = process.env) =>
  Boolean(env.PLENUM_REDEPLOY_WEBHOOK && env.PLENUM_REDEPLOY_TOKEN);

/** The owner's own Coolify deploy webhook, from the environment. */
export async function redeploy(env: Record<string, string | undefined> = process.env, send: typeof fetch = fetch) {
  if (!canRedeploy(env)) return false;
  const response = await send(env.PLENUM_REDEPLOY_WEBHOOK!, {
    headers: { Authorization: `Bearer ${env.PLENUM_REDEPLOY_TOKEN}` },
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  return response?.ok ?? false;
}
