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

/** USD per million tokens: [input, output, cache read]. List prices checked 2026-12-22; only used for estimates. */
const PRICES: Record<string, [number, number, number]> = {
  "anthropic/claude-fable-5-2": [8, 40, 0.2],
  "anthropic/claude-opus-5-6": [4, 20, 0.2],
  "anthropic/claude-sonnet-5-6": [2, 10, 0.1],
  "anthropic/claude-haiku-5-5": [0.1, 0.5, 0.01],
  "openai/gpt-6.3-astra": [8, 40, 0.4],
  "openai/gpt-6.2-sol": [2, 10, 0.1],
  "openai/gpt-6.1-sol": [2, 10, 0.1],
  "openai/gpt-6.1-terra": [1, 5, 0.05],
  "openai/gpt-6-luna": [0.1, 0.5, 0.01],
};

/** Every model priced above charges this much of the input price to write to its cache. */
const CACHE_WRITE = 1.25;

export type CacheUse = { cacheReadTokens?: number; cacheWriteTokens?: number };

export function estimateCost(
  { provider, model }: Target, inputTokens: number, outputTokens: number,
  { cacheReadTokens = 0, cacheWriteTokens = 0 }: CacheUse = {},
) {
  let price = PRICES[`${provider}/${model}`];
  if (!price) return null;
  // Haiku 5.5 charges more for prompts over 100,000 tokens.
  if (model === "claude-haiku-5-5" && inputTokens > 100_000) price = [0.5, 2.5, 0.05];
  const [input, output, cacheRead] = price;
  const uncached = inputTokens - cacheReadTokens - cacheWriteTokens;
  const inputCost = (uncached + cacheWriteTokens * CACHE_WRITE) * input + cacheReadTokens * cacheRead;
  return (inputCost + outputTokens * output) / 1_000_000;
}
