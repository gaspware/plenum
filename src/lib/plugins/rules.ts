/** What a plugin may be: a JSON description, never code inside Plenum. Also used in the browser. */
import { AGENT_TOOLS, MAX_AGENT_DESCRIPTION, MAX_AGENT_INSTRUCTIONS, validName } from "@/lib/custom-agents/rules";
import { MAX_DESCRIPTION, MAX_SKILL } from "@/lib/skills/rules";
import { msg } from "@/lib/i18n";

export const MANIFEST_FILE = "plenum-plugin.json";
export const MAX_MANIFEST = 200_000;
export const MAX_PLUGINS = 10;
/** Over all of a project's plugins: each one costs tokens on every agent step. */
export const MAX_PLUGIN_TOOLS = 40;
const MAX_COMMAND = 4_000;

export type PluginTool = { name: string; description: string; input: Record<string, unknown>; command: string };
export type PluginSkill = { name: string; description: string; body: string };
export type PluginAgent = { name: string; description: string; instructions: string; tools: string[] };
/** Either runs a command in the sandbox, or puts a prompt in the message box. */
export type PluginButton = { label: string } & ({ command: string; prompt?: never } | { prompt: string; command?: never });

export type Manifest = {
  name: string;
  version: string;
  description: string;
  tools: PluginTool[];
  skills: PluginSkill[];
  agents: PluginAgent[];
  buttons: PluginButton[];
};

/** Safe to send to the browser. */
export type Plugin = { id: string; source: string | null; enabled: boolean; manifest: Manifest };

export class PluginError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PluginError";
  }
}

type Fields = Record<string, unknown>;

function object(value: unknown, what: string, keys: string[]): Fields {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new PluginError(`${what} must be an object.`);
  // A misspelt key would otherwise be dropped without a word.
  const unknown = Object.keys(value).find((key) => !keys.includes(key));
  if (unknown !== undefined) throw new PluginError(`${what} has an unknown field "${unknown.slice(0, 40)}".`);
  return value as Fields;
}

function string(value: unknown, what: string, max: number) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text || text.length > max || text.includes("\0")) {
    throw new PluginError(`${what} must be text of at most ${max.toLocaleString("en-US")} characters.`);
  }
  return text;
}

function named(value: unknown, what: string, pattern: RegExp) {
  const name = string(value, what, 64);
  if (!pattern.test(name)) throw new PluginError(`${what} "${name}" may hold only lowercase letters, digits and dashes.`);
  return name;
}

function list<T>(value: unknown, what: string, max: number, item: (entry: unknown) => T, key: (item: T) => string): T[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > max) throw new PluginError(`"${what}" must be a list of at most ${max}.`);
  const items = value.map(item);
  if (new Set(items.map(key)).size !== items.length) throw new PluginError(msg(`Two entries in "${what}" have the same name.`));
  return items;
}

function tool(value: unknown): PluginTool {
  const t = object(value, "A tool", ["name", "description", "input", "command"]);
  const input = t.input === undefined ? { type: "object", properties: {} } : t.input;
  if (
    !input || typeof input !== "object" || Array.isArray(input) || (input as Fields).type !== "object" ||
    JSON.stringify(input).length > 4_000
  ) throw new PluginError(msg("A tool's input must be a JSON schema of type \"object\", at most 4,000 characters."));
  return {
    name: named(t.name, "A tool name", /^[a-z0-9][a-z0-9_-]{0,29}$/),
    description: string(t.description, "A tool description", 1_000),
    input: input as Fields,
    command: string(t.command, "A tool command", MAX_COMMAND),
  };
}

function skill(value: unknown): PluginSkill {
  const s = object(value, "A skill", ["name", "description", "body"]);
  return {
    name: named(s.name, "A skill name", /^[a-z0-9][a-z0-9._-]*$/),
    description: string(s.description, "A skill description", MAX_DESCRIPTION),
    body: string(s.body, "A skill body", MAX_SKILL),
  };
}

function agent(value: unknown): PluginAgent {
  const a = object(value, "An agent", ["name", "description", "instructions", "tools"]);
  const name = string(a.name, "An agent name", 40);
  if (!validName(name)) throw new PluginError(`"${name}" cannot be used as an agent name.`);
  const asked = Array.isArray(a.tools) ? a.tools : [];
  if (!asked.length || asked.some((t) => !(AGENT_TOOLS as readonly unknown[]).includes(t))) {
    throw new PluginError(msg(`An agent's tools must be some of: ${AGENT_TOOLS.join(", ")}.`));
  }
  return {
    name,
    description: string(a.description, "An agent description", MAX_AGENT_DESCRIPTION),
    instructions: string(a.instructions, "Agent instructions", MAX_AGENT_INSTRUCTIONS),
    tools: AGENT_TOOLS.filter((t) => asked.includes(t)),
  };
}

function button(value: unknown): PluginButton {
  const b = object(value, "A button", ["label", "command", "prompt"]);
  const label = string(b.label, "A button label", 30);
  if ((b.command === undefined) === (b.prompt === undefined)) {
    throw new PluginError(msg("A button needs either a command or a prompt."));
  }
  return b.command === undefined
    ? { label, prompt: string(b.prompt, "A button prompt", MAX_COMMAND) }
    : { label, command: string(b.command, "A button command", MAX_COMMAND) };
}

export function parseManifest(content: string): Manifest {
  if (content.length > MAX_MANIFEST) throw new PluginError(msg("The description file is too large."));
  let json: unknown;
  try {
    json = JSON.parse(content.replace(/^\uFEFF/, ""));
  } catch {
    throw new PluginError(msg("That is not a JSON file."));
  }
  const m = object(json, "The plugin", ["name", "version", "description", "tools", "skills", "agents", "buttons"]);
  return {
    name: named(m.name, "The plugin name", /^[a-z0-9][a-z0-9-]{0,19}$/),
    version: string(m.version, "The version", 20),
    description: string(m.description, "The description", 500),
    tools: list(m.tools, "tools", 20, tool, (t) => t.name),
    skills: list(m.skills, "skills", 10, skill, (s) => s.name),
    agents: list(m.agents, "agents", 5, agent, (a) => a.name),
    buttons: list(m.buttons, "buttons", 8, button, (b) => b.label),
  };
}
