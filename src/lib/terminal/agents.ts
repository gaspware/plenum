/**
 * The terminal agents a server can offer beside its shell. Each is its vendor's published package,
 * unmodified: the user signs in to it themselves, and Plenum never reads what it stores.
 */
export const AGENTS = {
  claude: {
    name: "Claude Code",
    command: "claude",
    dir: "/home/node/.claude",
    env: ["CLAUDE_CONFIG_DIR=/home/node/.claude", "DISABLE_AUTOUPDATER=1"],
    hosts: ["api.anthropic.com", "claude.ai", "console.anthropic.com", "platform.claude.com", "statsig.anthropic.com"],
  },
  codex: {
    name: "Codex",
    command: "codex",
    dir: "/home/node/.codex",
    env: ["CODEX_HOME=/home/node/.codex"],
    hosts: ["api.openai.com", "auth.openai.com", "chatgpt.com"],
  },
  vibe: {
    name: "Mistral Vibe",
    command: "vibe",
    dir: "/home/node/.vibe",
    env: ["VIBE_HOME=/home/node/.vibe", "VIBE_ENABLE_AUTO_UPDATE=false"],
    hosts: ["api.mistral.ai", "console.mistral.ai", "chat.mistral.ai"],
  },
  lumo: {
    name: "Lumo Code",
    command: "lumo",
    dir: "/home/node/.lumo",
    env: ["LUMO_HOME=/home/node/.lumo", "LUMO_CREDENTIALS=file", "LUMO_NO_UPDATE_CHECK=1"],
    hosts: ["lumo.proton.me", "lumo-api.proton.me", "account.proton.me"],
  },
  opencode: {
    name: "OpenCode",
    command: "opencode",
    dir: "/home/node/.opencode",
    env: [
      "XDG_DATA_HOME=/home/node/.opencode/data", "XDG_CONFIG_HOME=/home/node/.opencode/config",
      "OPENCODE_DISABLE_AUTOUPDATE=1",
    ],
    hosts: ["opencode.ai", "models.dev"],
  },
  copilot: {
    name: "GitHub Copilot CLI",
    command: "copilot",
    dir: "/home/node/.copilot",
    env: ["COPILOT_HOME=/home/node/.copilot", "COPILOT_AUTO_UPDATE=false"],
    hosts: ["api.github.com", "api.githubcopilot.com", "api.individual.githubcopilot.com", "api.business.githubcopilot.com"],
  },
} as const;

export type AgentId = keyof typeof AGENTS;
export const AGENT_IDS = Object.keys(AGENTS) as AgentId[];
export const isAgentId = (value: unknown): value is AgentId => typeof value === "string" && Object.hasOwn(AGENTS, value);
