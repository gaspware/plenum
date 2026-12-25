/** Alerts in Slack, Discord and Telegram. */
import { and, desc, eq } from "drizzle-orm";

import type { Db } from "@/db";
import { chatChannels, chatMessages, runEvents } from "@/db/schema";
import type { Payload } from "@/lib/alerts/push";
import { decrypt, encrypt } from "@/lib/crypto";
import { projectEnv } from "@/lib/variables";

import { sendMessage, type Config, type Kind } from "./services";

const MAX_QUOTE = 1500;

export type Channel = { id: string; userId: string; kind: Kind; includeMessage: boolean; config: Config };

const open = (row: typeof chatChannels.$inferSelect): Channel =>
  ({ ...row, kind: row.kind as Kind, config: JSON.parse(decrypt(row.config, "chat")) });

export async function listChannels(db: Db, userId: string) {
  return (await db.select().from(chatChannels).where(eq(chatChannels.userId, userId))).map(open);
}

export async function findChannel(db: Db, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return undefined;
  const [row] = await db.select().from(chatChannels).where(eq(chatChannels.id, id));
  return row && open(row);
}

export async function saveChannel(db: Db, userId: string, kind: Kind, config: Config, includeMessage: boolean) {
  const values = { userId, kind, config: encrypt(JSON.stringify(config), "chat"), includeMessage };
  const [row] = await db.insert(chatChannels).values(values)
    .onConflictDoUpdate({ target: [chatChannels.userId, chatChannels.kind], set: values }).returning();
  return open(row);
}

export const removeChannel = (db: Db, userId: string, kind: Kind) =>
  db.delete(chatChannels).where(and(eq(chatChannels.userId, userId), eq(chatChannels.kind, kind)));

export const HOW_TO_ANSWER: Record<Kind, string> = {
  telegram: "Reply to this message to answer.",
  slack: "Reply in this thread to answer.",
  discord: "Press Reply to answer.",
};

/** The orchestrator's last words, and the plan waiting for approval. */
async function lastWords(db: Db, projectId: string, conversationId: string, plan: boolean) {
  const [row] = await db.select().from(runEvents)
    .where(and(eq(runEvents.conversationId, conversationId), eq(runEvents.type, plan ? "plan" : "text")))
    .orderBy(desc(runEvents.id)).limit(1);
  const payload = row?.payload as { text?: string; title?: string; content?: string; threadId?: string } | undefined;
  if (!payload || payload.threadId) return "";
  const text = plan ? `${payload.title}\n\n${payload.content}` : (payload.text ?? "");
  const { scrub } = await projectEnv(db, projectId);
  const clean = scrub(text).trim();
  return clean.length > MAX_QUOTE ? `…${clean.slice(-MAX_QUOTE)}` : clean;
}

export type About = { projectId: string; conversationId?: string | null; plan?: boolean };

export async function sendChat(db: Db, userId: string, payload: Payload, about?: About, send = sendMessage) {
  for (const channel of await listChannels(db, userId)) {
    const { projectId, conversationId, plan = false } = about ?? {};
    const quote = channel.includeMessage && projectId && conversationId
      ? await lastWords(db, projectId, conversationId, plan) : "";
    const hint = conversationId
      ? `${HOW_TO_ANSWER[channel.kind]}${plan ? ' Send "approve" to build the plan.' : ""}` : "";
    const text = [`${payload.title}: ${payload.body}`, quote, payload.url, hint].filter(Boolean).join("\n\n");
    try {
      const messageId = await send(channel.kind, channel.config, text, conversationId ?? undefined);
      if (conversationId) {
        await db.insert(chatMessages).values({ channelId: channel.id, messageId, conversationId }).onConflictDoNothing();
      }
    } catch (error) {
      console.error(`Could not send a ${channel.kind} alert:`, (error as Error).message);
    }
  }
}
