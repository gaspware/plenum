/**
 * The user's published apps: whether each answers, checked from this server. It therefore says
 * nothing about Plenum's own server being down.
 */
import { and, asc, count, eq, gte, lt, sql } from "drizzle-orm";

import { getDb, type Db } from "@/db";
import { appChecks, liveApps, projects, reports } from "@/db/schema";
import { guardedProbe } from "@/lib/agents/guarded-fetch";
import { sendAlert } from "@/lib/alerts";
import { every } from "@/lib/schedule/ticker";
import { msg } from "@/lib/i18n";

const EVERY_MS = 5 * 60_000;
const WEEK_MS = 7 * 24 * 60 * 60_000;
/** Failed checks in a row before an app counts as down, so one hiccup alerts nobody. */
const DOWN_AFTER = 2;
const AT_ONCE = 5;

/** A message that is safe to show the user. */
export class AppError extends Error {}

export const BAD_ADDRESS = msg("Write the app's address as https://example.com.");

export function appAddress(value: string) {
  const url = value.length <= 500 ? URL.parse(value.trim()) : null;
  if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new AppError(BAD_ADDRESS);
  }
  return url.toString();
}

export async function saveApp(db: Db, projectId: string, address: string) {
  const url = appAddress(address);
  // A new address starts with no history.
  await db.delete(liveApps).where(eq(liveApps.projectId, projectId));
  await db.insert(liveApps).values({ projectId, url });
}

export const removeApp = (db: Db, projectId: string) => db.delete(liveApps).where(eq(liveApps.projectId, projectId));

type Deps = { send: typeof fetch; alert: typeof sendAlert };
const DEPS: Deps = { send: guardedProbe, alert: sendAlert };

async function ping(url: string, send: typeof fetch) {
  try {
    const response = await send(url, { signal: AbortSignal.timeout(10_000), headers: { "User-Agent": "Plenum" } });
    await response.body?.cancel();
    // A redirect or a sign-in wall is an app that answers.
    const ok = response.status < 400 || response.status === 401 || response.status === 403;
    return { ok, status: `Answered ${response.status}` };
  } catch (error) {
    const { name } = error as Error;
    return {
      ok: false,
      status: name === "BlockedAddressError" ? (error as Error).message
        : name === "TimeoutError" ? "No answer in 10 seconds" : "Could not connect",
    };
  }
}

export async function checkApp(db: Db, app: { projectId: string; url: string }, deps = DEPS, now = new Date()) {
  const { ok, status } = await ping(app.url, deps.send);
  // Matching the address too: it may have been changed or removed while we waited.
  const [updated] = await db.update(liveApps)
    .set({ failures: ok ? 0 : sql`${liveApps.failures} + 1`, lastStatus: status, lastCheckedAt: now })
    .where(and(eq(liveApps.projectId, app.projectId), eq(liveApps.url, app.url))).returning();
  if (!updated) return;
  await db.insert(appChecks).values({ projectId: app.projectId, ok, at: now });
  if (updated.failures === DOWN_AFTER) await deps.alert(db, { projectId: app.projectId, alert: "app_down" });
}

export async function checkApps(db: Db, deps = DEPS, now = new Date()) {
  await db.delete(appChecks).where(lt(appChecks.at, new Date(now.getTime() - WEEK_MS)));
  const apps = await db.select().from(liveApps);
  for (let i = 0; i < apps.length; i += AT_ONCE) {
    await Promise.all(apps.slice(i, i + AT_ONCE).map((app) => checkApp(db, app, deps, now)
      .catch((error: Error) => console.error("Could not check an app:", error.message))));
  }
}

/** The user's apps with a week's uptime and errors. */
export async function listApps(db: Db, userId: string, now = new Date()) {
  const since = new Date(now.getTime() - WEEK_MS);
  const apps = await db.select({ app: liveApps, project: projects }).from(liveApps)
    .innerJoin(projects, eq(projects.id, liveApps.projectId))
    .where(eq(projects.userId, userId)).orderBy(asc(projects.repository));
  return Promise.all(apps.map(async ({ app, project }) => {
    const [checks] = await db.select({
      total: count(), up: sql<number>`count(*) filter (where ${appChecks.ok})`.mapWith(Number),
    }).from(appChecks).where(and(eq(appChecks.projectId, project.id), gte(appChecks.at, since)));
    const errors = await db.$count(reports, and(
      eq(reports.projectId, project.id), eq(reports.kind, "error"),
      sql`${reports.status} <> 'dismissed'`, gte(reports.lastSeenAt, since),
    ));
    return {
      ...app, project, errors,
      down: app.failures >= DOWN_AFTER,
      uptime: checks.total ? (checks.up / checks.total) * 100 : null,
    };
  }));
}

export function startAppChecks() {
  every("app checks", EVERY_MS, () => checkApps(getDb()));
}
