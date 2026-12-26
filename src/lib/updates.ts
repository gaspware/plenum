/** Whether a newer Plenum release has been published. */
import { msg } from "@/lib/i18n";

import pkg from "../../package.json";

export type Release = { version: string; notes: string; url: string };

const LATEST = "https://api.github.com/repos/gaspware/plenum/releases/latest";
const RECHECK_MS = 6 * 60 * 60 * 1000;

export const VERSION: string = pkg.version;

const parts = (version: string) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version)?.slice(1).map(Number);

export function isNewer(candidate: string, current: string) {
  const [a, b] = [parts(candidate), parts(current)];
  if (!a || !b) return false;
  const at = a.findIndex((n, i) => n !== b[i]);
  return at >= 0 && a[at] > b[at];
}

/**
 * How to get `version` on this install. `PLENUM_DEPLOY` is set by the Coolify and published-image
 * Compose files. `PLENUM_BRANCH` is what Coolify says it builds from, and may be empty.
 */
export function upgradeSteps(version: string, env: Record<string, string | undefined> = process.env) {
  const line = version.split(".").slice(0, 2).join(".");
  const values = { version, branch: `release/${line}` };
  if (env.PLENUM_DEPLOY === "coolify") {
    const branch = env.PLENUM_BRANCH?.replace(/["']/g, "").trim() ?? "";
    if (branch === "main" || branch === values.branch) return { text: msg("Redeploy in Coolify."), values };
    if (branch.startsWith("release/")) return { text: msg("In Coolify, change the branch to {branch}, then redeploy."), values };
    return { text: msg("Redeploy in Coolify. If it builds from a release branch, change the branch to {branch} first."), values };
  }
  if (env.PLENUM_DEPLOY === "images") {
    return { text: msg("Set PLENUM_VERSION={version} in .env, then pull the images and start again. On a one-command install, run sudo plenum upgrade."), values };
  }
  return { text: msg("Check out v{version}, then run docker compose up -d --build --wait."), values };
}

let cache: { at: number; release: Promise<Release | null> } | undefined;

async function latest(): Promise<Release | null> {
  const response = await fetch(LATEST, {
    signal: AbortSignal.timeout(3_000),
    headers: { Accept: "application/vnd.github+json", "User-Agent": "Plenum" },
  });
  if (!response.ok) return null;
  const found = await response.json();
  return { version: String(found.tag_name).replace(/^v/, ""), notes: String(found.body ?? ""), url: String(found.html_url) };
}

/** The newer release; null when there is none, the check fails or `UPDATE_CHECK=off`. */
export async function availableUpdate(now = Date.now()): Promise<Release | null> {
  if (process.env.UPDATE_CHECK === "off") return null;
  if (!cache || now - cache.at > RECHECK_MS) cache = { at: now, release: latest().catch(() => null) };
  const release = await cache.release;
  return release && isNewer(release.version, VERSION) ? release : null;
}
