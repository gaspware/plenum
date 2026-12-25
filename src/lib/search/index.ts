/** One search over every project a user can open. A viewer of a shared project finds its chats alone. */
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";

import type { Db } from "@/db";
import { boardTasks, indexedFiles, plans } from "@/db/schema";
import { listProjects } from "@/lib/projects/create";
import { findProject, listSharedProjects } from "@/lib/projects/sharing";
import { likePattern, searchConversations, snippet } from "@/lib/runs/conversations";

const MAX_HITS = 20;

async function openable(db: Db, userId: string) {
  const names = new Map<string, string>();
  /** Projects whose plans and files the user may also see. */
  const full: string[] = [];
  for (const project of await listProjects(db, userId)) {
    names.set(project.id, project.repository);
    full.push(project.id);
  }
  for (const { id, repository } of await listSharedProjects(db, userId)) {
    if (await findProject(db, id, userId, "editor")) full.push(id);
    else if (!(await findProject(db, id, userId, "viewer"))) continue;
    names.set(id, repository);
  }
  return { names, full };
}

export async function searchAll(db: Db, userId: string, query: string) {
  const { names, full } = await openable(db, userId);
  const all = [...names.keys()];
  const pattern = likePattern(query);
  const project = (id: string) => ({ projectId: id, repository: names.get(id)!, viewOnly: !full.includes(id) });

  const [chats, planRows, taskRows, fileRows] = await Promise.all([
    searchConversations(db, all, query),
    db.select().from(plans)
      .where(and(inArray(plans.projectId, full), or(sql`${plans.title} ilike ${pattern}`, sql`${plans.content} ilike ${pattern}`)))
      .orderBy(desc(plans.createdAt)).limit(MAX_HITS),
    // The task board is the user's own, also in a shared project.
    db.select().from(boardTasks)
      .where(and(eq(boardTasks.userId, userId), inArray(boardTasks.projectId, all), sql`${boardTasks.prompt} ilike ${pattern}`))
      .orderBy(desc(boardTasks.createdAt)).limit(MAX_HITS),
    db.select().from(indexedFiles)
      .where(and(inArray(indexedFiles.projectId, full), or(sql`${indexedFiles.path} ilike ${pattern}`, sql`${indexedFiles.content} ilike ${pattern}`)))
      .orderBy(indexedFiles.projectId, indexedFiles.path).limit(MAX_HITS),
  ]);

  return {
    chats: chats.map((hit) => ({ ...hit, ...project(hit.projectId) })),
    plans: planRows.map((plan) => ({
      id: plan.id, title: plan.title, conversationId: plan.conversationId, content: plan.content,
      snippet: snippet(plan.content, query), ...project(plan.projectId),
    })),
    tasks: taskRows.map((task) => ({
      id: task.id, conversationId: task.conversationId, snippet: snippet(task.prompt, query), ...project(task.projectId),
    })),
    files: fileRows.map((file) => {
      const lines = file.content.split("\n");
      const at = lines.findIndex((line) => line.toLowerCase().includes(query.toLowerCase()));
      return {
        path: file.path, conversationId: file.conversationId, line: at < 0 ? null : at + 1,
        snippet: at < 0 ? "" : snippet(lines[at], query), ...project(file.projectId),
      };
    }),
  };
}
