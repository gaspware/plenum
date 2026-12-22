/**
 * The Claude Code chat view. A conversation lives in this process, like a terminal: a reload finds
 * it again, a restart of the app starts a new one. Only what the user types is ever sent.
 */
import type { Duplex } from "node:stream";

import type { ClaudeSandboxes } from "@/sandbox/claude";
import * as sandboxUse from "@/sandbox/limit";

export const MAX_MESSAGE = 100_000;
const MAX_ENTRIES = 500;
const MAX_DETAIL = 4000;

export type ChatSandbox = Pick<ClaudeSandboxes, "ensure" | "chat" | "answer" | "stopChat">;

export type Entry = { kind: "user" | "text" | "tool" | "error"; text: string };
export type Question = { id: string; tool: string; detail: string };
export type ChatState = { entries: Entry[]; questions: Question[]; running: boolean };

type Chat = ChatState & { session: string; stream?: Duplex; stopped?: boolean };

// On globalThis: route bundles can each load their own copy of this module.
const shared = globalThis as { plenumClaudeChats?: Map<string, Chat> };
const chats = (shared.plenumClaudeChats ??= new Map<string, Chat>());

function chatOf(key: string) {
  let chat = chats.get(key);
  if (!chat) chats.set(key, (chat = { entries: [], questions: [], running: false, session: "" }));
  return chat;
}

export function chatState(key: string): ChatState {
  const { entries, questions, running } = chats.get(key) ?? { entries: [], questions: [], running: false };
  return { entries, questions, running };
}

export class ChatBusyError extends Error {
  constructor() {
    super("Claude Code is still working on the last message.");
    this.name = "ChatBusyError";
  }
}

const clip = (text: string) => (text.length > MAX_DETAIL ? `${text.slice(0, MAX_DETAIL)}…` : text);

/** What a tool is about to do, in the words the user has to approve. */
export function describeInput(input: unknown) {
  const fields = (input ?? {}) as Record<string, unknown>;
  if (typeof fields.command === "string") return clip(fields.command);
  return clip(Object.entries(fields).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`).join("\n"));
}

function add(chat: Chat, kind: Entry["kind"], text: string) {
  chat.entries = [...chat.entries, { kind, text }].slice(-MAX_ENTRIES);
}

type Line = {
  type?: string; session_id?: string; id?: string; tool?: string; input?: unknown;
  is_error?: boolean; result?: string; code?: number; error?: string; parent_tool_use_id?: string | null;
  message?: { content?: { type: string; text?: string; name?: string; input?: unknown }[] };
};

function read(chat: Chat, raw: string) {
  let line: Line;
  try {
    line = JSON.parse(raw);
  } catch {
    return; // Keep-alives are empty lines.
  }
  if (line.session_id) chat.session = line.session_id;
  if (line.type === "assistant" && !line.parent_tool_use_id) {
    for (const block of line.message?.content ?? []) {
      if (block.type === "text" && block.text) add(chat, "text", block.text);
      if (block.type === "tool_use") add(chat, "tool", `${block.name}\n${describeInput(block.input)}`);
    }
  } else if (line.type === "plenum_permission" && line.id) {
    chat.questions = [...chat.questions, { id: line.id, tool: line.tool ?? "A tool", detail: describeInput(line.input) }];
  } else if (line.type === "result" && line.is_error) {
    add(chat, "error", line.result || "Claude Code could not finish.");
  } else if (line.type === "plenum_exit" && line.code && !chat.stopped && chat.entries.at(-1)?.kind !== "error") {
    add(chat, "error", line.error || "Claude Code stopped unexpectedly.");
  }
}

/** Starts Claude Code on one message and returns; `chatState` follows it. */
export async function sendMessage(sandbox: ChatSandbox, key: string, message: string, env: string[] = []) {
  const chat = chatOf(key);
  if (chat.running) throw new ChatBusyError();
  chat.running = true;
  chat.stopped = false;
  // Busy, so it is neither idle-stopped nor made to give way to another task's.
  const done = sandboxUse.markBusy(key);
  const finish = () => {
    if (!chat.running) return;
    chat.running = false;
    chat.questions = [];
    chat.stream = undefined;
    done();
  };
  try {
    await sandbox.ensure(key);
    const stream = await sandbox.chat(key, chat.session, message, env);
    chat.stream = stream;
    add(chat, "user", message);
    let buffered = "";
    stream.setEncoding("utf8");
    stream.on("data", (chunk: string) => {
      const lines = (buffered + chunk).split("\n");
      buffered = lines.pop()!;
      for (const line of lines) read(chat, line);
    });
    stream.on("error", () => stream.destroy());
    stream.on("end", finish);
    stream.on("close", finish);
  } catch (error) {
    finish();
    throw error;
  }
}

/** False when nothing is waiting for that answer. */
export async function answerQuestion(sandbox: ChatSandbox, key: string, id: string, allow: boolean) {
  const chat = chats.get(key);
  const question = chat?.questions.find((q) => q.id === id);
  if (!chat || !question) return false;
  await sandbox.answer(key, question.id, allow);
  chat.questions = chat.questions.filter((q) => q !== question);
  return true;
}

export async function stopChat(sandbox: ChatSandbox, key: string) {
  const chat = chats.get(key);
  if (!chat?.running) return;
  chat.stopped = true;
  await sandbox.stopChat(key);
}

/** Forgets the conversation, so the next message starts a new one. */
export function resetChat(key: string) {
  if (chats.get(key)?.running) throw new ChatBusyError();
  chats.delete(key);
}
