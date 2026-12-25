/** What a custom agent may be. Also used in the browser. */
import type { Target } from "@/lib/agents/models";

export const MAX_AGENTS = 10;
export const MAX_AGENT_INSTRUCTIONS = 10_000;
export const MAX_AGENT_DESCRIPTION = 300;

export const AGENT_TOOLS = [
  "list", "read", "search", "git_status", "git_diff", "edit", "write", "shell", "browser", "web_search", "web_fetch",
] as const;

const RESERVED = ["orchestrator", "scout", "builder", "reviewer"];

export const validName = (name: string) => /^[a-z0-9][a-z0-9-]{0,39}$/.test(name) && !RESERVED.includes(name);

export type CustomAgent = {
  name: string; description: string; instructions: string; model: Target | null; tools: string[];
};

/** One that can change files, so it takes turns with builder in the checkout. */
export const writes = (agent: Pick<CustomAgent, "tools">) =>
  agent.tools.some((tool) => tool === "edit" || tool === "write" || tool === "shell");

/** The built-in helper it counts as: its budget, project instructions, external tools and default model. */
export const baseSlot = (agent: Pick<CustomAgent, "tools">) => (writes(agent) ? "builder" : "scout");

export const agentList = (agents: CustomAgent[]) =>
  "The user also defined these helpers. Delegate to one when the task fits what it is for.\n" +
  agents.map((a) => `- ${a.name}: ${a.description.replace(/\s+/g, " ")}`).join("\n");
