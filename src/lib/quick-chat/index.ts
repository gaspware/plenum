/** Chats with a model and no repository, to ask or plan, which can move into a project. */
import { randomUUID } from "node:crypto";

import { and, desc, eq } from "drizzle-orm";

import type { Db } from "@/db";
import { projects, quickChats, type QuickMessage } from "@/db/schema";
import { callAgent } from "@/lib/agents/call";
import type { ModelClient } from "@/lib/agents/client";
import type { Provider } from "@/lib/agents/models";
import { redact } from "@/lib/agents/redact";
import { emit } from "@/lib/runs/events";
import { appendHistory } from "@/lib/runs/history";
import { createConversation } from "@/lib/workspaces";
import { msg } from "@/lib/i18n";

export const MAX_MESSAGE = 20_000;
/** Older messages are not sent to the model, to keep a long chat affordable. */
const SENT_MESSAGES = 30;

const INSTRUCTIONS =
  "You are Plenum's planning assistant. There is no repository, and you cannot run or change anything. " +
  "Answer questions, and help plan software. When asked for a plan, give short, concrete steps in Markdown.";

/** A message that is safe to show the user. */
export class QuickChatError extends Error {}

export type QuickChat = typeof quickChats.$inferSelect;

export async function findChat(db: Db, userId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return undefined;
  const [chat] = await db.select().from(quickChats).where(and(eq(quickChats.id, id), eq(quickChats.userId, userId)));
  return chat;
}

export function listChats(db: Db, userId: string) {
  const { id, title, provider, model, updatedAt } = quickChats;
  return db.select({ id, title, provider, model, updatedAt }).from(quickChats)
    .where(eq(quickChats.userId, userId)).orderBy(desc(quickChats.updatedAt)).limit(50);
}

export async function createChat(db: Db, userId: string, provider: Provider, model: string) {
  const [chat] = await db.insert(quickChats).values({ userId, title: "New chat", provider, model }).returning();
  return chat;
}

export async function deleteChat(db: Db, userId: string, id: string) {
  if (await findChat(db, userId, id)) await db.delete(quickChats).where(eq(quickChats.id, id));
}

/** Sends a message and stores the answer. The question is kept even when the model fails. */
export async function sendMessage(
  db: Db, chat: QuickChat, text: string,
  { onText, signal, client }: { onText?: (delta: string) => void; signal?: AbortSignal; client?: ModelClient } = {},
) {
  const content = redact(text.trim());
  if (!content || content.length > MAX_MESSAGE) throw new QuickChatError(msg(`Write at most ${MAX_MESSAGE} characters.`));
  const asked: QuickMessage[] = [...chat.messages, { role: "user", content }];
  const title = chat.messages.length ? chat.title : content.split("\n")[0].slice(0, 80);
  const save = (messages: QuickMessage[]) =>
    db.update(quickChats).set({ messages, title, updatedAt: new Date() }).where(eq(quickChats.id, chat.id));
  await save(asked);
  // The window starts with a question, as some providers require.
  const recent = asked.slice(-SENT_MESSAGES);
  const response = await callAgent(db, {
    projectId: chat.id, userId: chat.userId, runId: randomUUID(), slot: "orchestrator",
    account: { userId: chat.userId, repository: "Quick chat" },
    target: { provider: chat.provider, model: chat.model }, pinned: true,
    instructions: INSTRUCTIONS,
    messages: recent.slice(recent[0].role === "assistant" ? 1 : 0),
    abortSignal: signal, onText,
  }, client);
  await save([...asked, { role: "assistant", content: response.text }]);
  return response.text;
}

/** Starts a conversation in the project that carries the chat on. */
export async function moveChat(db: Db, userId: string, chatId: string, projectId: string) {
  const chat = await findChat(db, userId, chatId);
  if (!chat?.messages.length) throw new QuickChatError(msg("That chat is empty or no longer exists."));
  const [project] = /^[0-9a-f-]{36}$/i.test(projectId)
    ? await db.select().from(projects).where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    : [];
  if (!project || project.kind === "terminal") throw new QuickChatError(msg("Choose one of your projects."));
  const conversation = await createConversation(db, project.id, { title: chat.title });
  for (const { role, content } of chat.messages) {
    await emit(db, conversation.id, role === "user"
      ? { type: "user", text: content }
      : { type: "text", text: content, agent: "Quick chat", slot: "orchestrator", model: chat.model });
  }
  await appendHistory(db, conversation.id, chat.messages);
  return conversation.id;
}
