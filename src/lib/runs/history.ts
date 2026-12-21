/** The orchestrator's stored conversation, and its compaction when it grows long. */
import type { ModelMessage } from "ai";
import { and, asc, eq, gt } from "drizzle-orm";

import type { Db } from "@/db";
import { runEvents } from "@/db/schema";
import { callAgent, type AgentCall } from "@/lib/agents/call";
import type { ModelClient } from "@/lib/agents/client";

import { latestCompaction } from "./events";

/** About 30,000 tokens. */
export const COMPACT_AT_CHARS = 120_000;

/** One row per step, so a tool call is never stored without its result. */
export async function appendHistory(db: Db, conversationId: string, messages: ModelMessage[]) {
  await db.insert(runEvents).values({ conversationId, type: "history", payload: { messages } });
}

export async function loadHistory(db: Db, conversationId: string): Promise<ModelMessage[]> {
  const compaction = await latestCompaction(db, conversationId);
  const rows = await db.select().from(runEvents)
    .where(and(
      eq(runEvents.conversationId, conversationId),
      eq(runEvents.type, "history"),
      gt(runEvents.id, compaction?.id ?? 0),
    ))
    .orderBy(asc(runEvents.id));
  const messages = rows.flatMap((row) => (row.payload as { messages: ModelMessage[] }).messages);
  if (!compaction) return messages;
  const { summary } = compaction.payload as { summary: string };
  return [{ role: "user", content: `Summary of the conversation so far:\n${summary}` }, ...messages];
}

/** Call between turns. Returns whether older messages were replaced by a summary. */
export async function compactHistory(
  db: Db,
  conversationId: string,
  call: Omit<AgentCall, "messages">,
  client?: ModelClient,
) {
  const history = await loadHistory(db, conversationId);
  const transcript = JSON.stringify(history);
  if (transcript.length <= COMPACT_AT_CHARS) return false;
  const { text } = await callAgent(db, {
    ...call,
    instructions:
      "Summarize this coding conversation so work can continue from the summary alone. Keep the user's goals and " +
      "constraints, decisions, files changed, and open problems. Be brief.",
    messages: [{ role: "user", content: transcript }],
    maxOutputTokens: 2_000,
  }, client);
  await db.insert(runEvents).values({ conversationId, type: "compaction", payload: { summary: text } });
  return true;
}
