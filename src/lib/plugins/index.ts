/** A project's plugins: stored, and offered to agents and buttons. Their commands run only in the sandbox. Server only. */
import { jsonSchema, tool, type ToolSet } from "ai";
import { and, asc, eq } from "drizzle-orm";

import type { Db } from "@/db";
import { plugins } from "@/db/schema";
import { BlockedAddressError, guardedFetch, isAllowed } from "@/lib/agents/guarded-fetch";
import type { Slot } from "@/lib/agents/models";
import { redact } from "@/lib/agents/redact";
import { headTail } from "@/lib/agents/truncate";
import type { CustomAgent } from "@/lib/custom-agents/rules";
import type { Mode } from "@/lib/commands";
import type { Workspace } from "@/lib/runs/tools";
import type { Skill } from "@/lib/skills/rules";
import type { ProjectEnv } from "@/lib/variables";
import { withWriteLock } from "@/sandbox/lock";

import {
  MANIFEST_FILE, MAX_MANIFEST, MAX_PLUGIN_TOOLS, MAX_PLUGINS, parseManifest, PluginError,
  type Plugin, type PluginTool,
} from "./rules";
import { msg } from "@/lib/i18n";

export { PluginError };

const UUID = /^[0-9a-f-]{36}$/i;

export async function listPlugins(db: Db, projectId: string): Promise<Plugin[]> {
  return db.select({ id: plugins.id, source: plugins.source, enabled: plugins.enabled, manifest: plugins.manifest })
    .from(plugins).where(eq(plugins.projectId, projectId)).orderBy(asc(plugins.name));
}

/** A repository on GitHub means the description file at its root; a file's page means the file itself. */
export function manifestUrl(address: string) {
  const trimmed = address.trim();
  if (trimmed.length > 500 || !URL.canParse(trimmed)) throw new PluginError(msg("Enter a full address."));
  const url = new URL(trimmed);
  if (url.username || url.password || (url.protocol !== "https:" && !isAllowed(url))) {
    throw new PluginError(msg("The address must start with https:// and hold no user name or password."));
  }
  if (url.hostname !== "github.com") return url.href;
  const [owner, repo, kind, ...rest] = url.pathname.split("/").filter(Boolean);
  const raw = `https://raw.githubusercontent.com/${owner}/${repo?.replace(/\.git$/, "")}`;
  if (owner && repo && !kind) return `${raw}/HEAD/${MANIFEST_FILE}`;
  if (kind === "blob" && rest.length > 1) return `${raw}/${rest.join("/")}`;
  throw new PluginError(msg("Enter the repository's address, or the address of the description file."));
}

/** The description file at an address, without credentials, so public ones only. */
export async function fetchManifest(address: string) {
  const url = manifestUrl(address);
  try {
    const response = await guardedFetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new PluginError(msg(`The address answered HTTP ${response.status}. It must be public.`));
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.length;
      if (size > MAX_MANIFEST) throw new PluginError(msg("The description file is too large."));
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString();
  } catch (error) {
    if (error instanceof PluginError) throw error;
    if (error instanceof BlockedAddressError) throw new PluginError(error.message);
    throw new PluginError(msg("Could not read that address. Use the address of the file itself, without redirects."));
  }
}

/** Installs, or replaces the plugin of the same name. Never fetches: what was shown is what is saved. */
export async function installPlugin(db: Db, projectId: string, content: string, source: string | null) {
  const manifest = parseManifest(content);
  const all = await listPlugins(db, projectId);
  const others = all.filter((p) => p.manifest.name !== manifest.name);
  if (others.length >= MAX_PLUGINS) throw new PluginError(msg(`A project can have ${MAX_PLUGINS} plugins.`));
  const tools = others.reduce((sum, p) => sum + p.manifest.tools.length, manifest.tools.length);
  if (tools > MAX_PLUGIN_TOOLS) throw new PluginError(msg(`A project's plugins can have ${MAX_PLUGIN_TOOLS} tools in all.`));
  const set = { manifest, source: source ? manifestUrl(source) : null };
  await db.insert(plugins).values({ projectId, name: manifest.name, ...set })
    .onConflictDoUpdate({ target: [plugins.projectId, plugins.name], set });
}

export async function setPluginEnabled(db: Db, projectId: string, id: string, enabled: boolean) {
  if (!UUID.test(id)) return;
  await db.update(plugins).set({ enabled }).where(and(eq(plugins.id, id), eq(plugins.projectId, projectId)));
}

export async function removePlugin(db: Db, projectId: string, id: string) {
  if (!UUID.test(id)) return;
  await db.delete(plugins).where(and(eq(plugins.id, id), eq(plugins.projectId, projectId)));
}

type CommandContext = {
  sandbox: Workspace;
  checkout: string;
  signal: AbortSignal;
  scrub: ProjectEnv["scrub"];
};

/** Without the project's variables. Input is passed in the environment, never as part of the command. */
export async function runPluginCommand(
  { sandbox, checkout, signal, scrub }: CommandContext, command: string, input?: unknown,
) {
  const json = input === undefined ? undefined : JSON.stringify(input);
  if (json && json.length > 64_000) throw new Error(msg("The input is too large."));
  const result = await withWriteLock(checkout, () => sandbox.exec(checkout, ["sh", "-c", command], {
    signal, env: json === undefined ? undefined : [`PLUGIN_INPUT=${json}`],
  }));
  // Scrubbed before it is cut, which could otherwise let part of a secret through.
  const output = redact(scrub(`${result.stdout}${result.stderr}`));
  const failed = result.timedOut ? "The command timed out." : result.exitCode === 0 ? "" : `Exit code ${result.exitCode}`;
  return { ok: !failed, output: headTail([failed, output].filter(Boolean).join("\n")) || "Done, with no output." };
}

/** Agents that can already run commands, and only when changes are wanted. */
const allows = (slot: Slot, mode: Mode) => mode === "implement" && (slot === "builder" || slot === "reviewer");

/** What the enabled plugins add to one run. */
export async function openPlugins(db: Db, projectId: string) {
  const enabled = (await listPlugins(db, projectId)).filter((p) => p.enabled);
  const tools = new Map<string, PluginTool & { plugin: string }>(enabled.flatMap(({ manifest }) =>
    manifest.tools.map((t) => [`plugin_${manifest.name}__${t.name}`, { ...t, plugin: manifest.name }] as const)));
  const skills: Skill[] = enabled.flatMap((p) => p.manifest.skills.map((s) => ({ ...s, source: "plugin" as const })));
  const agents: CustomAgent[] = enabled.flatMap((p) => p.manifest.agents.map((a) => ({ ...a, model: null })));

  return {
    skills,
    agents,
    names: (mode: Mode) => (mode === "implement" ? [...tools.keys()] : []),
    tools(slot: Slot, mode: Mode): ToolSet {
      if (!allows(slot, mode)) return {};
      return Object.fromEntries([...tools].map(([name, t]) => [name, tool({
        description: `[plugin: ${t.plugin}] ${t.description}`,
        inputSchema: jsonSchema(t.input),
      })]));
    },
    has: (name: string) => tools.has(name),
    /** Failures are thrown, for the model to read. */
    async call(name: string, input: unknown, context: CommandContext) {
      const found = tools.get(name);
      if (!found) throw new Error(msg(`You do not have the tool "${name}"`));
      const { ok, output } = await runPluginCommand(context, found.command, input ?? {});
      if (!ok) throw new Error(output);
      return output;
    },
  };
}

export type PluginRun = Awaited<ReturnType<typeof openPlugins>>;

/** The first of each name stays. */
export const uniqueByName = <T extends { name: string }>(items: T[]) =>
  items.filter((item, i) => items.findIndex((other) => other.name === item.name) === i);
