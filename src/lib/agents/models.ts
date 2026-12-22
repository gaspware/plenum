import { LOCAL_PROVIDERS } from "@/lib/local/shared";

export const PROVIDERS = ["anthropic", "openai", "openrouter", "openai-compatible", ...LOCAL_PROVIDERS] as const;
export type Provider = (typeof PROVIDERS)[number];
export const SLOTS = ["orchestrator", "scout", "builder", "reviewer"] as const;
export type Slot = (typeof SLOTS)[number];
export type Target = { provider: Provider; model: string };

export const isProvider = (value: string): value is Provider => (PROVIDERS as readonly string[]).includes(value);

export const DEFAULT_NAMES: Record<Slot, string> = {
  orchestrator: "Orchestrator",
  scout: "Scout",
  builder: "Builder",
  reviewer: "Reviewer",
};

/** Scout gets a cheaper model than the orchestrator. */
export const DEFAULT_MODELS: Record<Provider, Record<Slot, string>> = {
  anthropic: {
    orchestrator: "claude-sonnet-5-6",
    scout: "claude-haiku-5-5",
    builder: "claude-sonnet-5-6",
    reviewer: "claude-sonnet-5-6",
  },
  openai: { orchestrator: "gpt-6.2-sol", scout: "gpt-6-luna", builder: "gpt-6.2-sol", reviewer: "gpt-6.2-sol" },
  openrouter: {
    orchestrator: "openrouter/auto",
    scout: "openrouter/auto",
    builder: "openrouter/auto",
    reviewer: "openrouter/auto",
  },
  // Depends on the endpoint; getAgentSlots fills it in.
  "openai-compatible": { orchestrator: "", scout: "", builder: "", reviewer: "" },
  // Whatever the PC has.
  ollama: { orchestrator: "", scout: "", builder: "", reviewer: "" },
  lmstudio: { orchestrator: "", scout: "", builder: "", reviewer: "" },
};

/** USD per million tokens: [input, output]. List prices checked 2026-12-21; only used for estimates. */
const PRICES: Record<string, [number, number]> = {
  "anthropic/claude-fable-5-2": [8, 40],
  "anthropic/claude-opus-5-6": [4, 20],
  "anthropic/claude-sonnet-5-6": [2, 10],
  "anthropic/claude-haiku-5-5": [0.1, 0.5],
  "openai/gpt-6.3-astra": [8, 40],
  "openai/gpt-6.2-sol": [2, 10],
  "openai/gpt-6.1-sol": [2, 10],
  "openai/gpt-6.1-terra": [1, 5],
  "openai/gpt-6-luna": [0.1, 0.5],
};

export function estimateCost({ provider, model }: Target, inputTokens: number, outputTokens: number) {
  let price = PRICES[`${provider}/${model}`];
  if (!price) return null;
  // Haiku 5.5 charges more for prompts over 100,000 tokens.
  if (model === "claude-haiku-5-5" && inputTokens > 100_000) price = [0.5, 2.5];
  return (inputTokens * price[0] + outputTokens * price[1]) / 1_000_000;
}
