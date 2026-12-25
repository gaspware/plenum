/** Everything that waits for the user, across their projects and the ones they can edit. */
import { and, desc, eq, inArray, sql } from "drizzle-orm";

import type { Db } from "@/db";
import {
  boards, boardTasks, ciFailures, conversations, inboxDismissed, networkHosts, projects, queuedMessages, runEvents, runs,
  reports, scheduleRuns, schedules,
} from "@/db/schema";
import { findOwner, pendingRequests } from "@/lib/auth/access";
import { listSharedProjects } from "@/lib/projects/sharing";
import { msg } from "@/lib/i18n";

export type InboxItem = {
  /** Names the exact event, for dismissing it. */
  key: string;
  title: string;
  repository: string;
  detail: string;
  href: string;
  at: Date;
};

const RESULTS = {
  opened: "opened a pull request",
  changes: "left changes to review",
  failed: "failed",
  stopped: "was stopped",
} as const;
const RESULT_STATUSES = Object.keys(RESULTS) as (keyof typeof RESULTS)[];

export async function listInbox(db: Db, userId: string): Promise<InboxItem[]> {
  const own = await db.select({ id: projects.id, repository: projects.repository }).from(projects)
    .where(eq(projects.userId, userId));
  const shared = (await listSharedProjects(db, userId)).filter((p) => p.role === "editor");
  const names = new Map([...own, ...shared].map((p) => [p.id, p.repository]));
  const ids = [...names.keys()];
  const ownIds = own.map((p) => p.id);
  const items: InboxItem[] = [];
  const link = (project: string, conversation?: string | null) =>
    `/projects/${project}${conversation ? `?conversation=${conversation}` : ""}`;
  const add = (project: string, item: Omit<InboxItem, "repository" | "href"> & { conversationId?: string | null }) => {
    const { conversationId, ...rest } = item;
    items.push({ ...rest, repository: names.get(project)!, href: link(project, conversationId) });
  };

  // Tasks and schedules say how they ended, so their conversations are not listed again as runs.
  const covered = new Set<string>();
  if (ids.length) {
    const tasks = await db.select().from(boardTasks)
      .where(and(eq(boardTasks.userId, userId), inArray(boardTasks.status, RESULT_STATUSES)));
    for (const t of tasks) {
      if (t.conversationId) covered.add(t.conversationId);
      if (!names.has(t.projectId)) continue;
      const status = t.status as keyof typeof RESULTS;
      add(t.projectId, {
        key: `task:${t.id}`, title: `Queued task ${RESULTS[status]}`, detail: t.prompt.slice(0, 160),
        at: t.finishedAt ?? t.createdAt, conversationId: t.conversationId,
      });
    }
    const scheduled = await db.select({ run: scheduleRuns, name: schedules.name }).from(scheduleRuns)
      .innerJoin(schedules, eq(schedules.id, scheduleRuns.scheduleId))
      .where(and(inArray(scheduleRuns.projectId, ids), inArray(scheduleRuns.status, RESULT_STATUSES)))
      .orderBy(desc(scheduleRuns.createdAt)).limit(50);
    for (const { run, name } of scheduled) {
      if (run.conversationId) covered.add(run.conversationId);
      add(run.projectId, {
        key: `schedule:${run.id}`, title: `Scheduled run ${RESULTS[run.status as keyof typeof RESULTS]}`, detail: name,
        at: run.finishedAt ?? run.createdAt, conversationId: run.conversationId,
      });
    }

    // The latest run of each conversation: an older failure that was since retried does not count.
    const latest = await db.selectDistinctOn([runs.conversationId]).from(runs)
      .where(inArray(runs.projectId, ids)).orderBy(runs.conversationId, desc(runs.createdAt));
    // A plan can be approved until the next message is sent.
    const planned = await db.select({
      conversationId: runEvents.conversationId,
      plan: sql<number>`max(${runEvents.id}) filter (where ${runEvents.type} = 'plan')`.mapWith(Number),
    }).from(runEvents).innerJoin(conversations, eq(conversations.id, runEvents.conversationId))
      .where(and(inArray(conversations.projectId, ids), sql`${runEvents.type} in ('plan', 'user')`))
      .groupBy(runEvents.conversationId)
      .having(sql`max(${runEvents.id}) filter (where ${runEvents.type} = 'plan')
        > coalesce(max(${runEvents.id}) filter (where ${runEvents.type} = 'user'), 0)`);
    const plans = new Map(planned.map((p) => [p.conversationId, p.plan]));
    const titles = new Map((await db.select({ id: conversations.id, title: conversations.title }).from(conversations)
      .where(inArray(conversations.projectId, ids))).map((c) => [c.id, c.title]));
    for (const run of latest) {
      const conversationId = run.conversationId;
      if (!conversationId) continue;
      const shared = { detail: titles.get(conversationId) ?? "", at: run.createdAt, conversationId };
      const plan = plans.get(conversationId);
      if (run.status === "done" && plan) add(run.projectId, { ...shared, key: `plan:${plan}`, title: msg("Plan waiting for approval") });
      else if (run.status === "failed" && !covered.has(conversationId)) {
        add(run.projectId, { ...shared, key: `failed:${run.id}`, title: msg("Run failed") });
      }
    }

    const held = await db.select().from(queuedMessages)
      .where(and(inArray(queuedMessages.projectId, ids), eq(queuedMessages.held, true)))
      .orderBy(desc(queuedMessages.createdAt));
    const seen = new Set<string>();
    for (const m of held) {
      if (seen.has(m.conversationId)) continue;
      seen.add(m.conversationId);
      add(m.projectId, {
        key: `held:${m.id}`, title: msg("Message waiting for you to send it"), detail: m.text.slice(0, 160), at: m.createdAt,
        conversationId: m.conversationId,
      });
    }

    const failures = await db.select().from(ciFailures)
      .where(and(inArray(ciFailures.projectId, ids), inArray(ciFailures.status, ["stopped", "failed", "limit"])))
      .orderBy(desc(ciFailures.createdAt)).limit(50);
    for (const f of failures) {
      add(f.projectId, { key: `ci:${f.id}`, title: msg("CI repair needs you"), detail: f.reason ?? f.check, at: f.createdAt });
    }
  }
  // Only the owner answers these.
  if (ownIds.length) {
    const reported = await db.select({
      id: reports.id, projectId: reports.projectId, kind: reports.kind, message: reports.message, at: reports.createdAt,
    }).from(reports).where(and(inArray(reports.projectId, ownIds), eq(reports.status, "new")))
      .orderBy(desc(reports.createdAt)).limit(50);
    for (const r of reported) {
      items.push({
        key: `report:${r.id}`, title: r.kind === "bug" ? "Bug report from a tester" : "Error from your app",
        detail: r.message.slice(0, 160), at: r.at, repository: names.get(r.projectId)!, href: `/projects/${r.projectId}/reports`,
      });
    }
    const hosts = await db.select().from(networkHosts)
      .where(and(inArray(networkHosts.projectId, ownIds), eq(networkHosts.status, "pending")));
    for (const h of hosts) {
      add(h.projectId, { key: `host:${h.id}`, title: msg("Website waiting for approval"), detail: h.host, at: h.createdAt });
    }
  }
  const [board] = await db.select().from(boards).where(eq(boards.userId, userId));
  if (board?.reason) {
    items.push({
      key: `board:${board.reason}:${new Date().toISOString().slice(0, 7)}`, title: msg("Task queue paused"),
      repository: msg("Task board"), detail: board.reason, href: "/board", at: new Date(),
    });
  }
  if ((await findOwner(db))?.id === userId) {
    for (const r of await pendingRequests(db)) {
      items.push({
        key: `access:${r.provider}:${r.externalId}`, title: msg("Someone asks for access"), repository: msg("Server"),
        detail: r.login, href: "/", at: r.createdAt,
      });
    }
  }

  const dismissed = new Set((await db.select({ key: inboxDismissed.key }).from(inboxDismissed)
    .where(eq(inboxDismissed.userId, userId))).map((d) => d.key));
  return items.filter((i) => !dismissed.has(i.key)).sort((a, b) => b.at.getTime() - a.at.getTime());
}

export async function dismiss(db: Db, userId: string, keys: string[]) {
  const rows = keys.filter((key) => key && key.length <= 200).slice(0, 200).map((key) => ({ userId, key }));
  if (rows.length) await db.insert(inboxDismissed).values(rows).onConflictDoNothing();
}
