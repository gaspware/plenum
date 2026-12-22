/**
 * TypeScript code intelligence: a language server inside the sandbox, spoken to from here. The
 * browser asks single questions and sends the text it asks about, so any window can use the one
 * server. Everything the server says comes from repository code and is treated as untrusted data.
 */
import { randomUUID } from "node:crypto";
import type { Duplex } from "node:stream";

import { every } from "@/lib/schedule/ticker";
import type { Sandboxes } from "@/sandbox";
import * as sandboxUse from "@/sandbox/limit";
import { withWriteLock } from "@/sandbox/lock";
import { WORKSPACE, workspacePath } from "@/sandbox/paths";

import { applyEdits, type Position, type TextEdit } from "./edits";
import { frame, reader } from "./wire";

export type LspSandbox = Pick<Sandboxes, "ensure" | "exec" | "readFile" | "writeFile" | "languageServer" | "stopLanguageServers">;

/** One server at a time: each can take half a gigabyte of its sandbox. */
const IDLE_MS = 10 * 60_000;
const ANSWER_MS = 20_000;
/** How often the workspace is looked through for changes made outside the editor. */
const LOOK_MS = 1500;
const MAX_ITEMS = 200;

export const LANGUAGES: Record<string, string> = {
  ts: "typescript", mts: "typescript", cts: "typescript", tsx: "typescriptreact",
  js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "javascriptreact",
};

export class MissingServerError extends Error {
  constructor() {
    super("This sandbox was built before code intelligence. Update it to use it.");
    this.name = "MissingServerError";
  }
}

type Session = {
  id: string;
  checkout: string;
  sandbox: LspSandbox;
  stream: Duplex;
  next: number;
  waiting: Map<number, (message: Record<string, unknown>) => void>;
  /** The text the server holds for each document the editor sent. */
  open: Map<string, { text: string; version: number }>;
  /** Modification times of the source files, to notice outside changes. */
  files?: Map<string, string>;
  lookedAt: number;
  usedAt: number;
  closed: boolean;
};

const shared = globalThis as { plenumLsp?: { current?: Session; queue: Promise<unknown> } };
const state = (shared.plenumLsp ??= { queue: Promise.resolve() });

/** One request at a time: starting, stopping and the document state must not interleave. */
function serial<T>(task: () => Promise<T>): Promise<T> {
  const result = state.queue.then(task);
  state.queue = result.catch(() => {});
  return result;
}

const uri = (path: string) => `file://${WORKSPACE}/${path.split("/").map(encodeURIComponent).join("/")}`;

/** The workspace path of a server's URI, or null for anything outside. */
export function pathOf(target: unknown) {
  if (typeof target !== "string" || !target.startsWith(`file://${WORKSPACE}/`)) return null;
  try {
    const path = workspacePath(decodeURIComponent(target.slice(`file://${WORKSPACE}/`.length)));
    return path === "." ? null : path;
  } catch {
    return null;
  }
}

const send = (session: Session, message: object) => session.stream.write(frame({ jsonrpc: "2.0", ...message }));
const notify = (session: Session, method: string, params: object) => send(session, { method, params });

function request(session: Session, method: string, params: object) {
  const id = ++session.next;
  return new Promise<unknown>((resolve, reject) => {
    const timer = setTimeout(() => {
      session.waiting.delete(id);
      notify(session, "$/cancelRequest", { id });
      reject(new Error("The language server took too long."));
    }, ANSWER_MS);
    session.waiting.set(id, (message) => {
      clearTimeout(timer);
      session.waiting.delete(id);
      const error = message.error as { message?: string } | undefined;
      if (error) reject(new Error(error.message || "The language server could not answer."));
      else resolve(message.result);
    });
    send(session, { id, method, params });
  });
}

function end(session: Session) {
  if (session.closed) return;
  session.closed = true;
  if (state.current === session) state.current = undefined;
  for (const answer of [...session.waiting.values()]) answer({ error: { message: "The language server stopped." } });
}

async function stop(session: Session) {
  end(session);
  await session.sandbox.stopLanguageServers(session.checkout)
    .catch((error: Error) => console.error("Could not stop the language server:", error.message));
  session.stream.destroy();
}

async function start(sandbox: LspSandbox, checkout: string) {
  if (state.current) await stop(state.current);
  await sandbox.ensure(checkout);
  // Servers left by an earlier run of the app.
  await sandbox.stopLanguageServers(checkout).catch(() => {});
  const id = randomUUID();
  const stream = await sandbox.languageServer(checkout, id);
  if (!stream) throw new MissingServerError();
  const session: Session = {
    id, checkout, sandbox, stream, next: 0, waiting: new Map(), open: new Map(), lookedAt: 0, usedAt: Date.now(), closed: false,
  };
  const receive = reader(
    (message) => {
      if (typeof message.method !== "string") return session.waiting.get(message.id as number)?.(message);
      // The server's own requests (registrations, settings) need an answer, not an action.
      if (message.id !== undefined) {
        const items = (message.params as { items?: unknown[] } | undefined)?.items;
        send(session, { id: message.id, result: message.method === "workspace/configuration" ? (items ?? []).map(() => null) : null });
      }
    },
    () => void stop(session),
  );
  stream.on("data", receive);
  stream.on("error", () => end(session));
  stream.on("close", () => end(session));
  await request(session, "initialize", {
    processId: null,
    rootUri: `file://${WORKSPACE}`,
    capabilities: {
      textDocument: {
        hover: { contentFormat: ["plaintext"] },
        completion: { completionItem: { snippetSupport: false, documentationFormat: ["plaintext"] } },
        diagnostic: {},
      },
    },
  });
  notify(session, "initialized", {});
  state.current = session;
  every("language-server-idle", 60_000, async () => {
    const idle = state.current;
    if (idle && Date.now() - idle.usedAt >= IDLE_MS) await serial(() => stop(idle));
  });
  return session;
}

/** Sources, their settings and installed package lists. */
const LIST = `find . \\( -name .git -o -name node_modules -o -name .next \\) -prune -o -type f \\( \
-name '*.[cm]ts' -o -name '*.[cm]js' -o -name '*.ts' -o -name '*.tsx' -o -name '*.js' -o -name '*.jsx' -o -name '*.json' \\) \
-printf '%P\\0%T@\\0' | head -z -n 40000`;

/**
 * The server is not told about changes on disk, so they are looked for before it answers. A changed
 * file the editor had sent is closed again: the disk is newer, and the next question resends it.
 */
async function lookForChanges(session: Session) {
  if (Date.now() - session.lookedAt < LOOK_MS) return;
  const { stdout } = await session.sandbox.exec(session.checkout, ["sh", "-c", LIST], { maxOutputBytes: 4 * 1024 * 1024 });
  session.lookedAt = Date.now();
  const parts = stdout.toString().split("\0");
  const files = new Map<string, string>();
  for (let i = 0; i + 1 < parts.length; i += 2) files.set(parts[i], parts[i + 1]);
  const before = session.files;
  session.files = files;
  if (!before) return;
  // 1 created, 2 changed, 3 deleted.
  const changes = [
    ...[...files].filter(([path, time]) => before.get(path) !== time).map(([path]) => ({ path, type: before.has(path) ? 2 : 1 })),
    ...[...before.keys()].filter((path) => !files.has(path)).map((path) => ({ path, type: 3 })),
  ];
  if (!changes.length) return;
  for (const { path } of changes) close(session, path);
  notify(session, "workspace/didChangeWatchedFiles", { changes: changes.map(({ path, type }) => ({ uri: uri(path), type })) });
}

function close(session: Session, path: string) {
  if (session.open.delete(path)) notify(session, "textDocument/didClose", { textDocument: { uri: uri(path) } });
}

function sync(session: Session, path: string, text: string) {
  const known = session.open.get(path);
  if (known?.text === text) return;
  const version = (known?.version ?? 0) + 1;
  session.open.set(path, { text, version });
  if (known) {
    notify(session, "textDocument/didChange", { textDocument: { uri: uri(path), version }, contentChanges: [{ text }] });
  } else {
    const languageId = LANGUAGES[path.slice(path.lastIndexOf(".") + 1).toLowerCase()];
    notify(session, "textDocument/didOpen", { textDocument: { uri: uri(path), languageId, version, text } });
  }
}

export const KINDS = ["completion", "hover", "diagnostics", "definition", "references", "rename"] as const;

export type Question = {
  kind: (typeof KINDS)[number];
  path: string;
  /** The editor's current text of `path`. */
  text: string;
  position: Position;
  newName?: string;
  /** Files with unsaved edits, which a rename must not touch. */
  unsaved?: string[];
};

export type Completion = { label: string; kind?: number; detail?: string };
export type Diagnostic = { start: Position; end: Position; severity: number; message: string };
export type Location = { path: string; line: number; character: number; length: number; preview?: string };

type Range = { start: Position; end: Position };
type ServerLocation = { uri?: string; range?: Range; targetUri?: string; targetSelectionRange?: Range };

const string = (value: unknown, max = 4000) => (typeof value === "string" ? value.slice(0, max) : undefined);
const position = (value: Position | undefined): Position =>
  ({ line: Math.max(0, Math.trunc(Number(value?.line)) || 0), character: Math.max(0, Math.trunc(Number(value?.character)) || 0) });

/** Locations in the workspace, and whether some lie outside it. */
function locations(result: unknown) {
  const all = (Array.isArray(result) ? result : result ? [result] : []) as ServerLocation[];
  const found: Location[] = [];
  for (const item of all.slice(0, MAX_ITEMS)) {
    const path = pathOf(item.targetUri ?? item.uri);
    const range = item.targetSelectionRange ?? item.range;
    if (!path || !range) continue;
    const start = position(range.start);
    const stop = position(range.end);
    found.push({ path, ...start, length: stop.line === start.line ? stop.character - start.character : 0 });
  }
  return { locations: found, outside: all.length > 0 && !found.length };
}

/** Adds the line each location is on, to tell references apart. */
async function previews(session: Session, found: Location[]) {
  const files = new Map<string, string[]>();
  for (const location of found) {
    let lines = files.get(location.path);
    if (!lines) {
      const text = session.open.get(location.path)?.text
        ?? (await session.sandbox.readFile(session.checkout, location.path).catch(() => Buffer.alloc(0))).toString();
      files.set(location.path, (lines = text.split(/\r\n|\r|\n/)));
    }
    location.preview = lines[location.line]?.trim().slice(0, 200);
  }
}

async function rename(session: Session, question: Question, at: object) {
  const newName = question.newName?.trim();
  if (!newName) throw new Error("Type the new name.");
  const result = (await request(session, "textDocument/rename", { ...at, newName })) as {
    changes?: Record<string, { range: Range; newText: string }[]>;
    documentChanges?: { textDocument?: { uri?: string }; edits?: { range: Range; newText: string }[] }[];
  } | null;
  const entries: [string | undefined, { range: Range; newText: string }[]][] = result?.documentChanges
    ? result.documentChanges.map((change) => [change.textDocument?.uri, change.edits ?? []])
    : Object.entries(result?.changes ?? {});
  if (!entries.length) throw new Error("This cannot be renamed.");
  const files = entries.map(([target, edits]) => {
    const path = pathOf(target);
    if (!path || path.split("/").includes("node_modules")) {
      throw new Error("This is also used in a dependency or outside the project, so it was not renamed.");
    }
    return { path, edits: edits.map((e): TextEdit => ({ start: position(e.range.start), end: position(e.range.end), newText: String(e.newText) })) };
  });
  const blocked = files.filter((file) => question.unsaved?.includes(file.path));
  if (blocked.length) throw new Error(`Save ${blocked.map((f) => f.path).join(", ")} first.`);
  // Every file is read before any is written; a save in between fails that write.
  const planned = await withWriteLock(session.checkout, () => Promise.all(files.map(async ({ path, edits }) => {
    const data = await session.sandbox.readFile(session.checkout, path);
    return { path, data, content: applyEdits(data.toString(), edits) };
  })));
  const { fileVersion } = await import("@/sandbox");
  for (const { path, data, content } of planned) {
    await session.sandbox.writeFile(session.checkout, path, content, fileVersion(data));
    close(session, path);
  }
  session.lookedAt = 0;
  return { renamed: planned.map((file) => file.path) };
}

export function ask(sandbox: LspSandbox, checkout: string, question: Question) {
  return serial(async () => {
    const path = workspacePath(question.path);
    let session = state.current;
    if (!session || session.checkout !== checkout) session = await start(sandbox, checkout);
    session.usedAt = Date.now();
    sandboxUse.touch(checkout);
    // Typing may reuse a recent look; everything else must see what is on disk now.
    if (question.kind !== "completion" && question.kind !== "hover") session.lookedAt = 0;
    await lookForChanges(session);
    // Questions about other files use the disk, not text another question left behind.
    if (question.kind === "references" || question.kind === "rename") {
      for (const other of [...session.open.keys()]) if (other !== path) close(session, other);
    }
    sync(session, path, question.text);
    const document = { textDocument: { uri: uri(path) } };
    const at = { ...document, position: position(question.position) };

    if (question.kind === "completion") {
      const result = (await request(session, "textDocument/completion", at)) as
        { items?: unknown[]; isIncomplete?: boolean } | unknown[] | null;
      const items = (Array.isArray(result) ? result : result?.items ?? []) as
        { label?: unknown; kind?: number; detail?: unknown; sortText?: string }[];
      // The editor filters what it is given, so send what starts like the word at the cursor.
      const line = question.text.split(/\r\n|\r|\n/)[question.position.line] ?? "";
      const word = /[\w$]*$/.exec(line.slice(0, question.position.character))![0].toLowerCase();
      const matching = items.filter((item) => typeof item.label === "string" && item.label.toLowerCase().startsWith(word))
        .sort((a, b) => String(a.sortText ?? a.label).localeCompare(String(b.sortText ?? b.label)));
      return {
        items: matching.slice(0, MAX_ITEMS).map((item): Completion => ({ label: string(item.label, 200)!, kind: item.kind, detail: string(item.detail, 200) })),
        complete: matching.length <= MAX_ITEMS && !(!Array.isArray(result) && result?.isIncomplete),
      };
    }
    if (question.kind === "hover") {
      const result = (await request(session, "textDocument/hover", at)) as { contents?: unknown } | null;
      const contents = result?.contents;
      const text = (Array.isArray(contents) ? contents : [contents])
        .map((part) => (typeof part === "string" ? part : (part as { value?: unknown } | undefined)?.value))
        .filter((part) => typeof part === "string").join("\n\n");
      return { text: text.slice(0, 4000) };
    }
    if (question.kind === "diagnostics") {
      const result = (await request(session, "textDocument/diagnostic", document)) as
        { items?: { range: Range; severity?: number; message?: unknown }[] } | null;
      return {
        diagnostics: (result?.items ?? []).slice(0, MAX_ITEMS).map((item): Diagnostic => ({
          start: position(item.range.start), end: position(item.range.end),
          severity: item.severity ?? 1, message: string(item.message, 1000) ?? "",
        })),
      };
    }
    if (question.kind === "definition") return locations(await request(session, "textDocument/definition", at));
    if (question.kind === "references") {
      const found = locations(await request(session, "textDocument/references", { ...at, context: { includeDeclaration: true } }));
      await previews(session, found.locations);
      return found;
    }
    return rename(session, question, at);
  });
}

/** The editor closed a file: its unsaved text no longer counts. */
export const forget = (checkout: string, path: string) =>
  serial(async () => {
    if (state.current?.checkout === checkout) close(state.current, workspacePath(path));
  });

export const stopLanguageServer = () => serial(async () => void (state.current && (await stop(state.current))));
