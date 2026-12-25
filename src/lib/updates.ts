/** Whether a newer Plenum release has been published. */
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
