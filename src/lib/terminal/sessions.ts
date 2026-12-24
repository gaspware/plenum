/**
 * Interactive terminals. A session lives in this process, apart from any request, so a reloaded
 * page finds it again with its recent output. A restart of the app ends all sessions.
 */
import { randomUUID } from "node:crypto";
import type { Duplex } from "node:stream";

import type { Sandboxes } from "@/sandbox";
import { claudeKey } from "@/sandbox/claude";
import * as sandboxUse from "@/sandbox/limit";

export const MAX_TERMINALS = 3;
export const SCROLLBACK_BYTES = 200_000;

export type TerminalSandbox = Pick<Sandboxes, "ensure" | "terminal" | "killTerminals">;

export type Listener = {
  /** `replay` marks output from before this listener joined. */
  data: (chunk: Buffer, replay?: boolean) => void;
  /** The shell ended or the session was closed. */
  end: () => void;
};

export type TerminalSize = { cols: number; rows: number };

type Session = {
  id: string;
  projectId: string;
  checkout: string;
  createdAt: number;
  /** Unset while the shell is starting. */
  stream?: Duplex;
  resize?: (cols: number, rows: number) => Promise<void>;
  sandbox: TerminalSandbox;
  output: Buffer[];
  size: number;
  listeners: Set<Listener>;
};

export class TerminalLimitError extends Error {
  constructor() {
    super(`This task already has ${MAX_TERMINALS} terminals. Close one first.`);
    this.name = "TerminalLimitError";
  }
}

// On globalThis: route bundles can each load their own copy of this module.
const shared = globalThis as { plenumTerminals?: Map<string, Session> };
const sessions = (shared.plenumTerminals ??= new Map<string, Session>());

const inCheckout = (checkout: string) => [...sessions.values()].filter((s) => s.checkout === checkout);

export const clampSize = (cols: unknown, rows: unknown): TerminalSize => {
  const clamp = (value: unknown, fallback: number) =>
    Number.isInteger(value) ? Math.min(Math.max(value as number, 2), 500) : fallback;
  return { cols: clamp(cols, 80), rows: clamp(rows, 24) };
};

/** The open terminals of a checkout, oldest first. */
export const listTerminals = (checkout: string) =>
  inCheckout(checkout).filter((s) => s.stream).sort((a, b) => a.createdAt - b.createdAt).map((s) => ({ id: s.id }));

export const isClaudeTerminal = (id: string) => {
  const checkout = sessions.get(id)?.checkout;
  return checkout !== undefined && checkout === claudeKey(checkout.slice(claudeKey("").length));
};

/** The project a terminal belongs to, for the access check. */
export const terminalProject = (id: string) => sessions.get(id)?.projectId;

type Open = { projectId: string; checkout: string; size: TerminalSize; env?: string[] };

export async function openTerminal(sandbox: TerminalSandbox, { projectId, checkout, size, env }: Open) {
  if (inCheckout(checkout).length >= MAX_TERMINALS) throw new TerminalLimitError();
  const id = randomUUID();
  // Registered before anything is awaited: it counts against the limit and survives the cleanup below.
  const session: Session = {
    id, projectId, checkout, sandbox, createdAt: Date.now(), output: [], size: 0, listeners: new Set(),
  };
  sessions.set(id, session);
  try {
    await sandbox.ensure(checkout);
    // Shells left by an earlier run of the app, whose sessions are gone.
    await sandbox.killTerminals(checkout, { keep: inCheckout(checkout).map((s) => s.id) })
      .catch((error: Error) => console.error("Could not stop old terminals:", error.message));
    const { stream, resize } = await sandbox.terminal(checkout, id, size, env);
    session.stream = stream;
    session.resize = resize;
    stream.on("data", (chunk: Buffer) => receive(session, chunk));
    stream.on("error", () => stream.destroy());
    stream.on("close", () => end(session));
    stream.on("end", () => end(session));
    return { id };
  } catch (error) {
    sessions.delete(id);
    throw error;
  }
}

function receive(session: Session, chunk: Buffer) {
  // The keep-alive's NUL bytes are not output, and must not keep the sandbox from going idle.
  const data = chunk.includes(0) ? Buffer.from(chunk.filter((byte) => byte !== 0)) : chunk;
  if (!data.length) return;
  sandboxUse.touch(session.checkout);
  session.output.push(data);
  session.size += data.length;
  while (session.size > SCROLLBACK_BYTES) {
    const excess = session.size - SCROLLBACK_BYTES;
    const first = session.output[0];
    if (first.length <= excess) session.output.shift();
    else session.output[0] = first.subarray(excess);
    session.size -= Math.min(excess, first.length);
  }
  for (const listener of session.listeners) listener.data(data);
}

function end(session: Session) {
  if (!sessions.delete(session.id)) return;
  for (const listener of session.listeners) listener.end();
  session.listeners.clear();
}

/** Sends the recent output, then what follows. Returns how to stop, or null when there is no such session. */
export function watchTerminal(id: string, listener: Listener) {
  const session = sessions.get(id);
  if (!session) return null;
  if (session.size) listener.data(Buffer.concat(session.output), true);
  session.listeners.add(listener);
  return () => void session.listeners.delete(listener);
}

/** Keystrokes for the shell. False when the terminal has ended. */
export function writeTerminal(id: string, data: string) {
  const session = sessions.get(id);
  if (!session?.stream?.writable) return false;
  sandboxUse.touch(session.checkout);
  session.stream.write(data);
  return true;
}

export async function resizeTerminal(id: string, { cols, rows }: TerminalSize) {
  const session = sessions.get(id);
  if (!session?.resize) return false;
  await session.resize(cols, rows);
  return true;
}

/** Ends the session and kills what it started. */
export async function closeTerminal(id: string) {
  const session = sessions.get(id);
  if (!session) return;
  end(session);
  await session.sandbox.killTerminals(session.checkout, { only: id })
    .catch((error: Error) => console.error("Could not stop the terminal:", error.message));
  session.stream?.destroy();
}
