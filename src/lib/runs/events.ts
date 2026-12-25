/** Run events are stored in PostgreSQL and pushed to open workspaces. In memory: one app instance. */
import { and, asc, desc, eq, gt } from "drizzle-orm";

import type { Db } from "@/db";
import { runEvents } from "@/db/schema";
import type { Mode } from "@/lib/commands";
import type { Slot } from "@/lib/agents/models";
import type { Block } from "@/lib/display/shared";
import type { ImageInfo } from "@/lib/images/shared";
import type { Kind } from "@/lib/memory/rules";

import type { FileChange } from "./checkpoints";

/** `threadId` marks what a helper did in its own thread. */
export type Speaker = { agent: string; slot: Slot; model: string; threadId?: string };
export type ThreadStatus = "working" | "needs_you" | "done" | "failed" | "stopped";

export type RunEvent =
  /** `steered`: added while the run was already going. */
  | { type: "user"; text: string; mode?: Mode; images?: ImageInfo[]; steered?: boolean }
  /** An agent saved a plan, for the user to edit and approve. */
  | { type: "plan"; planId: string; title: string; content: string }
  /** A helper's thread started or changed state. */
  | { type: "thread"; threadId: string; title: string; slot: Slot; agent?: string; status: ThreadStatus }
  | ({ type: "text"; text: string } & Speaker)
  | ({ type: "tool"; tool: string; input: string } & Speaker)
  | ({ type: "tool_result"; ok: boolean; output: string; snapshot?: string; sources?: string[] } & Speaker)
  | { type: "notice"; text: string; failed?: boolean }
  /** What an agent saw in its browser. The image is stored like an attached one. */
  | ({ type: "screenshot"; imageId: string; path: string; screen: "desktop" | "phone"; width: number; height: number } & Speaker)
  /** A file an agent showed the user: chart, table, notebook. */
  | ({ type: "display"; path: string; blocks: Block[] } & Speaker)
  /** An agent saved a project note, or changed one. */
  | ({ type: "memory"; noteId: string; kind: Kind; text: string; previous?: { kind: Kind; text: string } } & Speaker)
  /** What a run changed. `files` is capped; `total` counts them all. */
  | { type: "changes"; runId: string; files: FileChange[]; total: number }
  /** What shows that a finished run works: the test command, the screenshots and the cost. */
  | ({ type: "proof" } & Proof)
  | { type: "undo"; runId: string; redo: boolean; count: number }
  | { type: "status"; status: "running" | "done" | "stopped" | "failed" };

export type Proof = {
  runId: string;
  /** Missing when the project has no test command or the run changed nothing. */
  tests?: { command: string; passed: boolean; seconds: number; output: string };
  screenshots: { imageId: string; path: string; screen: "desktop" | "phone" }[];
  files: number;
  /** Pages as they were before the run and after it. */
  compared?: { path: string; screen: "desktop" | "phone"; before: string; after: string }[];
  tokens: number;
  costUsd: number;
  /** Tokens from models without a price, which costUsd leaves out. */
  unpricedTokens: number;
};

export type StoredEvent = RunEvent & { id: number };

/** Unsaved text of the message being streamed. `null` clears it. */
export type Partial = (Speaker & { text: string }) | null;

/** A message waiting for a run. See followups.ts. */
export type QueuedItem = {
  id: string; kind: "steer" | "next"; text: string; mode: Mode; imageIds: string[]; held: boolean;
};

export type Message = { event: StoredEvent } | { partial: Partial } | { queue: QueuedItem[] };

type Channel = { listeners: Set<(message: Message) => void>; partial: Partial };

// On globalThis: route bundles can each load their own copy of this module.
const shared = globalThis as { plenumChannels?: Map<string, Channel> };
const channels = (shared.plenumChannels ??= new Map());

function channel(conversationId: string) {
  let found = channels.get(conversationId);
  if (!found) channels.set(conversationId, (found = { listeners: new Set(), partial: null }));
  return found;
}

export function setPartial(conversationId: string, partial: Partial) {
  const target = channel(conversationId);
  target.partial = partial;
  for (const listener of target.listeners) listener({ partial });
}

export function setQueue(conversationId: string, queue: QueuedItem[]) {
  for (const listener of channel(conversationId).listeners) listener({ queue });
}

export async function emit(db: Db, conversationId: string, event: RunEvent) {
  const { type, ...payload } = event;
  const [row] = await db.insert(runEvents).values({ conversationId, type, payload }).returning({ id: runEvents.id });
  for (const listener of channel(conversationId).listeners) listener({ event: { ...event, id: row.id } });
}

/** Model history shares the table but is never sent to the browser. */
export const HIDDEN = ["history", "compaction"];

/** Sends stored events after `afterId`, then live ones, without gaps or repeats. */
export async function subscribe(db: Db, conversationId: string, afterId: number, send: (message: Message) => void) {
  const target = channel(conversationId);
  let waiting: Message[] | null = [];
  let last = afterId;
  const deliver = (message: Message) => {
    if ("event" in message) {
      if (message.event.id <= last) return;
      last = message.event.id;
    }
    send(message);
  };
  const listener = (message: Message) => (waiting ? void waiting.push(message) : deliver(message));
  target.listeners.add(listener);
  const unsubscribe = () => void target.listeners.delete(listener);
  try {
    const rows = await db.select().from(runEvents)
      .where(and(eq(runEvents.conversationId, conversationId), gt(runEvents.id, afterId))).orderBy(asc(runEvents.id));
    for (const row of rows) {
      if (HIDDEN.includes(row.type)) continue;
      deliver({ event: { ...(row.payload as object), type: row.type, id: row.id } as StoredEvent });
    }
  } catch (error) {
    unsubscribe();
    throw error;
  }
  send({ partial: target.partial });
  for (const message of waiting) deliver(message);
  waiting = null;
  return unsubscribe;
}

export async function latestCompaction(db: Db, conversationId: string) {
  const [row] = await db.select().from(runEvents)
    .where(and(eq(runEvents.conversationId, conversationId), eq(runEvents.type, "compaction")))
    .orderBy(desc(runEvents.id)).limit(1);
  return row;
}
