/** The stored messages a user sent while their project was busy. Starting them is in queue.ts. */
import { and, asc, eq, inArray, sql } from "drizzle-orm";

import type { Db } from "@/db";
import { conversations, queuedMessages } from "@/db/schema";

import { setQueue } from "./events";

export const MAX_QUEUED = 20;

export type Queued = typeof queuedMessages.$inferSelect;

const oldestFirst = [asc(queuedMessages.createdAt), asc(queuedMessages.id)];

export const listQueued = (db: Db, conversationId: string) =>
  db.select().from(queuedMessages).where(eq(queuedMessages.conversationId, conversationId)).orderBy(...oldestFirst);

/** Sends the conversation's waiting messages to its open workspaces. */
export async function publishQueue(db: Db, conversationId: string) {
  setQueue(conversationId, (await listQueued(db, conversationId)).map(
    ({ id, kind, text, mode, imageIds, held }) => ({ id, kind, text, mode, imageIds, held }),
  ));
}

export async function addQueued(db: Db, row: typeof queuedMessages.$inferInsert) {
  const [added] = await db.insert(queuedMessages).values(row).returning();
  await publishQueue(db, added.conversationId);
  return added;
}

export const countQueued = (db: Db, projectId: string) =>
  db.$count(queuedMessages, eq(queuedMessages.projectId, projectId));

/** The conversations that share a checkout. */
const inWorkspace = (db: Db, projectId: string, workspace: string) =>
  db.select({ id: conversations.id }).from(conversations).where(and(
    eq(conversations.projectId, projectId),
    sql`coalesce(${conversations.workspaceId}, ${conversations.projectId}) = ${workspace}`,
  ));

export const hasWaiting = async (db: Db, projectId: string, workspace: string) =>
  (await db.$count(queuedMessages, and(
    inArray(queuedMessages.conversationId, inWorkspace(db, projectId, workspace)),
    eq(queuedMessages.held, false),
  ))) > 0;

/** Removes and returns a message, so that only one caller gets to use it. */
export async function takeQueued(db: Db, projectId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return undefined;
  const [row] = await db.delete(queuedMessages)
    .where(and(eq(queuedMessages.projectId, projectId), eq(queuedMessages.id, id))).returning();
  if (row) await publishQueue(db, row.conversationId);
  return row;
}

/** Every message of the project that is free to start, with the checkout it needs. */
export const listReady = (db: Db, projectId: string) =>
  db.select({
    id: queuedMessages.id,
    workspace: sql<string>`coalesce(${conversations.workspaceId}, ${conversations.projectId})`,
  }).from(queuedMessages)
    .innerJoin(conversations, eq(conversations.id, queuedMessages.conversationId))
    .where(and(eq(queuedMessages.projectId, projectId), eq(queuedMessages.held, false)))
    .orderBy(...oldestFirst);

/** Claims the instructions waiting for a conversation's running run. */
export async function takeSteering(db: Db, conversationId: string) {
  const rows = await db.delete(queuedMessages).where(and(
    eq(queuedMessages.conversationId, conversationId),
    eq(queuedMessages.kind, "steer"),
    eq(queuedMessages.held, false),
  )).returning();
  if (rows.length) await publishQueue(db, conversationId);
  return rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
}

/** After a run that stopped, failed or ended in a plan, nothing starts until the user says so. */
export async function holdQueued(db: Db, projectId: string, workspace: string) {
  const rows = await db.update(queuedMessages).set({ held: true }).where(and(
    inArray(queuedMessages.conversationId, inWorkspace(db, projectId, workspace)),
    eq(queuedMessages.held, false),
  )).returning();
  for (const conversationId of new Set(rows.map((r) => r.conversationId))) await publishQueue(db, conversationId);
}
