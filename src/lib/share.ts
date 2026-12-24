/** Read-only public links to a conversation. */
import { and, desc, eq, max } from "drizzle-orm";

import type { Db } from "@/db";
import { conversations, runEvents, shareLinks } from "@/db/schema";
import { transcript } from "@/lib/runs/conversations";
import { hashToken, newToken } from "@/lib/secret-token";

/** The link covers the conversation as it is now. The token is returned once and not stored. */
export async function createShare(db: Db, conversationId: string) {
  const [{ last }] = await db.select({ last: max(runEvents.id) }).from(runEvents)
    .where(eq(runEvents.conversationId, conversationId));
  const token = newToken();
  await db.insert(shareLinks).values({ conversationId, tokenHash: hashToken(token), lastEventId: last ?? 0 });
  return token;
}

export function listShares(db: Db, projectId: string) {
  return db.select({ id: shareLinks.id, title: conversations.title, createdAt: shareLinks.createdAt }).from(shareLinks)
    .innerJoin(conversations, eq(conversations.id, shareLinks.conversationId))
    .where(eq(conversations.projectId, projectId)).orderBy(desc(shareLinks.createdAt));
}

export async function revokeShare(db: Db, projectId: string, id: string) {
  const [link] = (await listShares(db, projectId)).filter((share) => share.id === id);
  if (link) await db.delete(shareLinks).where(and(eq(shareLinks.id, id)));
}

export async function readShare(db: Db, token: string) {
  const [link] = await db.select({ share: shareLinks, title: conversations.title }).from(shareLinks)
    .innerJoin(conversations, eq(conversations.id, shareLinks.conversationId))
    .where(eq(shareLinks.tokenHash, hashToken(token)));
  if (!link) return null;
  return { title: link.title, events: await transcript(db, link.share.conversationId, link.share.lastEventId) };
}
