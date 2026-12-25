/** A project's conversations, and their Markdown export. */
import { and, asc, desc, eq, inArray, lte, notInArray, sql } from "drizzle-orm";

import type { Db } from "@/db";
import { conversations, runEvents } from "@/db/schema";

import { HIDDEN, type StoredEvent } from "./events";

/** The newest first. */
export function listConversations(db: Db, projectId: string) {
  return db.select({ id: conversations.id, title: conversations.title }).from(conversations)
    .where(eq(conversations.projectId, projectId)).orderBy(desc(conversations.createdAt));
}

export type ChatHit = { id: string; projectId: string; title: string; snippet: string };

const MAX_HITS = 20;
const AROUND = 60;

/** For `ilike`: the text itself, anywhere. */
export const likePattern = (query: string) => `%${query.replace(/[\\%_]/g, "\\$&")}%`;

export function snippet(text: string, query: string) {
  const flat = text.replace(/\s+/g, " ");
  const at = Math.max(0, flat.toLowerCase().indexOf(query.toLowerCase()));
  const from = Math.max(0, at - AROUND);
  const to = at + query.length + AROUND;
  return `${from ? "…" : ""}${flat.slice(from, to)}${to < flat.length ? "…" : ""}`;
}

/** Chats whose name or messages hold the text, one hit each, the latest match first. */
export async function searchConversations(db: Db, projects: string | string[], query: string): Promise<ChatHit[]> {
  const within = inArray(conversations.projectId, [projects].flat());
  const pattern = likePattern(query);
  const text = sql<string>`${runEvents.payload}->>'text'`;
  const messages = await db.selectDistinctOn([conversations.id], {
    id: conversations.id, projectId: conversations.projectId, title: conversations.title, text, at: runEvents.id,
  }).from(runEvents).innerJoin(conversations, eq(conversations.id, runEvents.conversationId))
    .where(and(within, inArray(runEvents.type, ["user", "text"]), sql`${text} ilike ${pattern}`))
    .orderBy(conversations.id, desc(runEvents.id));
  const named = await db.select({ id: conversations.id, projectId: conversations.projectId, title: conversations.title }).from(conversations)
    .where(and(within, sql`${conversations.title} ilike ${pattern}`))
    .orderBy(desc(conversations.createdAt));
  const hits = messages.sort((a, b) => b.at - a.at)
    .map((m) => ({ id: m.id, projectId: m.projectId, title: m.title, snippet: snippet(m.text, query) }));
  const found = new Set(hits.map((h) => h.id));
  return [...named.filter((n) => !found.has(n.id)).map((n) => ({ ...n, snippet: "" })), ...hits].slice(0, MAX_HITS);
}

const code = (text: string) => text.replace(/^/gm, "    ");

function section(event: StoredEvent) {
  switch (event.type) {
    case "user":
      return [`## You\n\n${event.text}`, ...(event.images ?? []).map((i) => `_Attached image: ${i.name}_`)].join("\n\n");
    case "text":
      return `## ${event.agent} (${event.model})\n\n${event.text}`;
    case "tool":
      return code(`${event.agent}: ${event.tool} ${event.input}`);
    case "notice":
      return `> ${event.text.replace(/\n/g, "\n> ")}`;
    case "status":
      return event.status === "stopped" || event.status === "failed" ? `> Run ${event.status}.` : null;
    default:
      return null; // Tool output is left out, and a plan repeats the answer above it.
  }
}

export async function exportMarkdown(db: Db, conversation: { id: string; title: string }) {
  const rows = await db.select().from(runEvents)
    .where(and(eq(runEvents.conversationId, conversation.id), notInArray(runEvents.type, HIDDEN)))
    .orderBy(asc(runEvents.id));
  const sections = rows.flatMap((row) =>
    section({ ...(row.payload as object), type: row.type, id: row.id } as StoredEvent) ?? []);
  return [`# ${conversation.title.replace(/\s+/g, " ")}`, ...sections].join("\n\n") + "\n";
}

/** What a reader of a conversation sees, up to the event `upTo`. Tool output is left out. */
export async function transcript(db: Db, conversationId: string, upTo?: number) {
  const rows = await db.select().from(runEvents)
    .where(and(
      eq(runEvents.conversationId, conversationId), notInArray(runEvents.type, [...HIDDEN, "tool_result"]),
      upTo === undefined ? undefined : lte(runEvents.id, upTo),
    ))
    .orderBy(asc(runEvents.id));
  return rows.map((row) => ({ ...(row.payload as object), type: row.type, id: row.id }) as StoredEvent);
}
