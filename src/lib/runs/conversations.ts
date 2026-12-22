/** A project's conversations, and their Markdown export. */
import { and, asc, desc, eq, notInArray } from "drizzle-orm";

import type { Db } from "@/db";
import { conversations, runEvents } from "@/db/schema";

import { HIDDEN, type StoredEvent } from "./events";

/** The newest first. */
export function listConversations(db: Db, projectId: string) {
  return db.select({ id: conversations.id, title: conversations.title }).from(conversations)
    .where(eq(conversations.projectId, projectId)).orderBy(desc(conversations.createdAt));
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
