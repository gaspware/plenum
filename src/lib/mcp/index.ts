/** A project's MCP servers: stored, and offered to agents during a run. Server only. */
import { jsonSchema, tool, type ToolSet } from "ai";
import { and, asc, eq } from "drizzle-orm";

import type { Db } from "@/db";
import { mcpServers } from "@/db/schema";
import { BlockedAddressError, isAllowed } from "@/lib/agents/guarded-fetch";
import type { Slot } from "@/lib/agents/models";
import { redact } from "@/lib/agents/redact";
import { headTail } from "@/lib/agents/truncate";
import { decrypt, encrypt } from "@/lib/crypto";
import type { Mode } from "@/lib/runs/tools";
import { scrubber } from "@/lib/variables/scrub";

import { CALL_TIMEOUT_MS, connect, discover, type Client } from "./client";
import { MAX_SERVERS, MAX_TOOLS_ON, NAME_PATTERN, type McpServer, type McpTool } from "./rules";
import { msg } from "@/lib/i18n";

type Row = typeof mcpServers.$inferSelect;

export class McpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "McpError";
  }
}

// Bound to the address too, so a stored credential cannot be sent anywhere else.
const purpose = (projectId: string, url: string) => `mcp:${projectId}:${url}`;

const credential = (row: Row) => (row.secret ? decrypt(row.secret, purpose(row.projectId, row.url)) : "");

const headersFor = (headerName: string | null, value: string): Record<string, string> =>
  headerName && value ? { [headerName]: value } : {};

/** A server may echo the credential back, in a result or an error. */
function scrubCredential(value: string) {
  const token = value.replace(/^(bearer|basic|token)\s+/i, "");
  const scrub = scrubber(token.length >= 4 ? [{ name: "MCP_CREDENTIAL", value: token }] : []);
  return (text: string) => redact(scrub(text));
}

const rows = (db: Db, projectId: string) =>
  db.select().from(mcpServers).where(eq(mcpServers.projectId, projectId)).orderBy(asc(mcpServers.createdAt));

const shown = ({ id, name, url, headerName, enabled, tools }: Row): McpServer =>
  ({ id, name, url, headerName, enabled, tools });

export const listServers = async (db: Db, projectId: string) => (await rows(db, projectId)).map(shown);

async function find(db: Db, projectId: string, id: string) {
  const row = (await rows(db, projectId)).find((r) => r.id === id);
  if (!row) throw new McpError(msg("That server is no longer there."));
  return row;
}

const update = (db: Db, row: Row, set: Partial<Row>) =>
  db.update(mcpServers).set(set).where(and(eq(mcpServers.id, row.id), eq(mcpServers.projectId, row.projectId)));

/** Connects for the list of tools. Failures are explained without the credential. */
async function reach(url: string, headerName: string | null, value: string, transport?: Row["transport"]) {
  try {
    return await discover(url, headersFor(headerName, value), transport);
  } catch (error) {
    if (error instanceof BlockedAddressError) throw new McpError(error.message);
    const message = error instanceof Error ? error.message : String(error);
    const reason = scrubCredential(value)(message.replace(/^[\s\S]*?\(HTTP (\d+)\): /, "The server answered HTTP $1: ")).slice(0, 300);
    const hint = /HTTP 40[13]\b/.test(reason) ? " Check the token and what it may access." : "";
    throw new McpError(msg(`Could not connect. ${reason.replace(/\.?$/, ".")}${hint}`));
  }
}

/** Tools that were on stay on, unless they are now able to write where before they only read. */
const keepChoices = (fresh: McpTool[], old: McpTool[]) => fresh.map((next) => {
  const before = old.find((t) => t.name === next.name);
  return { ...next, on: Boolean(before?.on && (!before.readOnly || next.readOnly)) };
});

export type ServerInput = {
  /** Set to change a saved server. */
  id?: string;
  name: string;
  url: string;
  headerName: string;
  /** Empty keeps the saved value, as long as the address and header are unchanged. */
  value: string;
};

/** Saves only a server that could be reached. */
export async function saveServer(db: Db, projectId: string, input: ServerInput) {
  const name = input.name.trim().toLowerCase();
  if (!NAME_PATTERN.test(name)) throw new McpError(msg("Use up to 20 letters, digits and dashes for the name."));
  const address = input.url.trim();
  if (address.length > 500 || !URL.canParse(address)) throw new McpError(msg("Enter the server's full address."));
  const url = new URL(address);
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.hash) {
    throw new McpError(msg("The address must start with https:// and hold no user name or password."));
  }
  const headerName = input.headerName.trim() || null;
  if (headerName && !/^[A-Za-z0-9-]{1,64}$/.test(headerName)) throw new McpError(msg("That is not a header name."));

  const all = await rows(db, projectId);
  const old = input.id ? await find(db, projectId, input.id) : undefined;
  if (all.some((r) => r.name === name && r.id !== old?.id)) throw new McpError(msg(`There is already a server named ${name}.`));
  if (!old && all.length >= MAX_SERVERS) throw new McpError(msg(`A project can have ${MAX_SERVERS} servers.`));

  let value = input.value.trim();
  if (value.length > 4_000 || /[\r\n\0]/.test(value)) throw new McpError(msg("The credential must be one line."));
  if (headerName?.toLowerCase() === "authorization" && value && !/\s/.test(value)) value = `Bearer ${value}`;
  if (headerName && !value) {
    if (old?.url !== url.href || old.headerName !== headerName || !old.secret) {
      throw new McpError(msg("Enter the token again: a saved one is never sent to a new address."));
    }
    value = credential(old);
  }
  if (!headerName) value = "";
  if (value && url.protocol === "http:" && !isAllowed(url)) {
    throw new McpError(msg("Use https://, so that the token is not sent unencrypted."));
  }

  const found = await reach(url.href, headerName, value);
  const set = {
    name, url: url.href, headerName, transport: found.transport,
    secret: value ? encrypt(value, purpose(projectId, url.href)) : null,
    // Another address is another server, whose tools have not been chosen yet.
    tools: keepChoices(found.tools, old?.url === url.href ? old.tools : []),
  };
  if (old) await update(db, old, set);
  else await db.insert(mcpServers).values({ projectId, ...set });
}

export async function refreshServer(db: Db, projectId: string, id: string) {
  const row = await find(db, projectId, id);
  const found = await reach(row.url, row.headerName, credential(row), row.transport);
  await update(db, row, { tools: keepChoices(found.tools, row.tools) });
}

const countOn = (all: Row[]) => all.filter((r) => r.enabled).flatMap((r) => r.tools).filter((t) => t.on).length;

/** Turns the server on or off, or chooses which of its tools are on. */
export async function chooseTools(db: Db, projectId: string, id: string, change: { enabled?: boolean; on?: string[] }) {
  const row = await find(db, projectId, id);
  const next = {
    ...row,
    enabled: change.enabled ?? row.enabled,
    tools: change.on ? row.tools.map((t) => ({ ...t, on: change.on!.includes(t.name) })) : row.tools,
  };
  const all = (await rows(db, projectId)).map((r) => (r.id === id ? next : r));
  if (countOn(all) > MAX_TOOLS_ON && countOn(all) > countOn(await rows(db, projectId))) {
    throw new McpError(msg(`A project can have ${MAX_TOOLS_ON} tools on at once. Turn some off first.`));
  }
  await update(db, row, { enabled: next.enabled, tools: next.tools });
}

export async function deleteServer(db: Db, projectId: string, id: string) {
  await db.delete(mcpServers).where(and(eq(mcpServers.id, id), eq(mcpServers.projectId, projectId)));
}

/** Model APIs accept only these characters, and at most 64 of them. */
function toolName(server: string, name: string, taken: Set<string>) {
  const base = `${server}__${name}`.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
  let unique = base;
  for (let i = 2; taken.has(unique); i++) unique = `${base.slice(0, 61)}_${i}`;
  return unique;
}

/** Builder may use every tool that is on. The agents that only read get the read-only ones. */
const allows = (slot: Slot, mode: Mode, readOnly: boolean) =>
  slot !== "orchestrator" && (readOnly || (slot === "builder" && mode === "implement"));

type Content = { type: string; text?: string; resource?: { text?: string; uri?: string } };

/** Text only: pictures and binary data would cost tokens and cannot be redacted. */
function asText(result: { content?: unknown; structuredContent?: unknown; toolResult?: unknown }) {
  const parts = Array.isArray(result.content) ? (result.content as Content[]) : [];
  const text = parts
    .map((part) => part.text ?? part.resource?.text ?? `[${part.type} left out${part.resource?.uri ? `: ${part.resource.uri}` : ""}]`)
    .join("\n");
  const other = result.structuredContent ?? result.toolResult;
  return text || (other === undefined ? "" : JSON.stringify(other));
}

/** The tools of one run. Connects when a tool is first called, and reuses the connection. */
export async function openMcp(db: Db, projectId: string) {
  const chosen = new Map<string, { row: Row; tool: McpTool }>();
  const taken = new Set<string>();
  for (const row of await rows(db, projectId)) {
    if (!row.enabled) continue;
    for (const entry of row.tools.filter((t) => t.on)) {
      const name = toolName(row.name, entry.name, taken);
      taken.add(name);
      chosen.set(name, { row, tool: entry });
    }
  }
  const clients = new Map<string, Promise<Client>>();

  const open = (row: Row, signal: AbortSignal) => {
    let client = clients.get(row.id);
    if (!client) {
      const headers = headersFor(row.headerName, credential(row));
      client = connect({ url: row.url, transport: row.transport, headers }, signal);
      clients.set(row.id, client);
    }
    return client;
  };

  return {
    names: (mode: Mode) =>
      [...chosen].filter(([, c]) => mode === "implement" || c.tool.readOnly).map(([name]) => name),

    tools(slot: Slot, mode: Mode): ToolSet {
      return Object.fromEntries([...chosen].filter(([, c]) => allows(slot, mode, c.tool.readOnly)).map(
        ([name, { row, tool: t }]) => [name, tool({
          description: `[external: ${row.name}] ${t.description}`,
          inputSchema: jsonSchema(t.inputSchema),
        })],
      ));
    },

    /** Returns text that is safe for the model. Failures are thrown, for the model to read. */
    async call(name: string, input: unknown, mode: Mode, signal: AbortSignal) {
      const entry = chosen.get(name);
      if (!entry || (mode !== "implement" && !entry.tool.readOnly)) throw new Error(msg(`You do not have the tool "${name}"`));
      const { row } = entry;
      const scrub = scrubCredential(credential(row));
      try {
        const client = await open(row, signal);
        const result = await client.callTool({
          name: entry.tool.name,
          arguments: (input ?? {}) as Record<string, unknown>,
          options: { signal, timeout: CALL_TIMEOUT_MS },
        });
        // Scrubbed before it is cut, which could otherwise let part of a secret through.
        const output = headTail(scrub(asText(result)));
        if (result.isError) throw new McpError(output || msg("The tool failed."));
        return output || "Done, with no output.";
      } catch (error) {
        // A broken connection is opened again on the next call.
        if (!(error instanceof McpError)) {
          void clients.get(row.id)?.then((c) => c.close()).catch(() => {});
          clients.delete(row.id);
        }
        signal.throwIfAborted();
        throw new Error(headTail(scrub(error instanceof Error ? error.message : String(error))));
      }
    },

    async close() {
      await Promise.allSettled([...clients.values()].map(async (client) => (await client).close()));
      clients.clear();
    },
  };
}

export type McpRun = Awaited<ReturnType<typeof openMcp>>;
