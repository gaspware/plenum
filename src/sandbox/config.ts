import { AGENT_IDS, type AgentId } from "@/lib/terminal/agents";

function positive(value: string | undefined, fallback: number) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

export function sandboxConfig(env: Record<string, string | undefined> = process.env) {
  return {
    dockerHost: env.DOCKER_HOST || "tcp://socket-proxy:2375",
    image: env.SANDBOX_IMAGE || "plenum-sandbox:latest",
    memoryBytes: Math.round(positive(env.SANDBOX_MEMORY_MB, 2048) * 1024 * 1024),
    /** Sandboxes that may run at once, over all projects. Each can use `memoryBytes`. */
    maxRunning: Math.max(1, Math.floor(positive(env.SANDBOX_MAX_RUNNING, 3))),
    idleMs: positive(env.SANDBOX_IDLE_MINUTES, 30) * 60_000,
    nanoCpus: Math.round(positive(env.SANDBOX_CPUS, 2) * 1e9),
    // Long enough for builds and test runs.
    commandTimeoutSeconds: Math.min(positive(env.SANDBOX_COMMAND_TIMEOUT_SECONDS, 600), 600),
  };
}

/** The terminal agents this server offers: CLAUDE_CODE=1, and the others named in TERMINAL_AGENTS. */
export function enabledAgents(env: Record<string, string | undefined> = process.env): AgentId[] {
  const named = (env.TERMINAL_AGENTS ?? "").toLowerCase().split(/[\s,]+/);
  return AGENT_IDS.filter((id) => (id === "claude" ? env.CLAUDE_CODE === "1" : named.includes(id)));
}

/** Android builds are off unless the operator builds the SDK into the sandbox image with ANDROID=1. */
export function androidConfig(env: Record<string, string | undefined> = process.env) {
  return {
    enabled: env.ANDROID === "1",
    memoryBytes: Math.round(positive(env.ANDROID_MEMORY_MB, 5120) * 1024 * 1024),
  };
}

/** Claude Code is off unless the operator builds it into the sandbox image with CLAUDE_CODE=1. */
export function claudeConfig(env: Record<string, string | undefined> = process.env) {
  const enabled = env.CLAUDE_CODE === "1";
  return {
    enabled,
    chat: enabled && env.CLAUDE_CODE_CHAT === "1",
    memoryBytes: Math.round(positive(env.CLAUDE_CODE_MEMORY_MB, 4096) * 1024 * 1024),
    maxRunning: Math.max(1, Math.floor(positive(env.CLAUDE_CODE_MAX_RUNNING, 1))),
  };
}

export type ClaudeConfig = ReturnType<typeof claudeConfig>;

export type SandboxConfig = ReturnType<typeof sandboxConfig>;
