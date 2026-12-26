import { LOCAL_PROVIDERS } from "@/lib/local/shared";

export const PROVIDERS = ["anthropic", "openai", "google", "mistral", "lumo", "openrouter", "openai-compatible", ...LOCAL_PROVIDERS] as const;
export type Provider = (typeof PROVIDERS)[number];
/** The host that takes Lumo API keys. */
export const LUMO_URL = "https://lumo-api.proton.me/v1";
export const SLOTS = ["orchestrator", "scout", "builder", "reviewer"] as const;
export type Slot = (typeof SLOTS)[number];
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];
/** Without effort the model's own default applies. */
export type Target = { provider: Provider; model: string; effort?: Effort | null; fast?: boolean };

const BASIC: readonly Effort[] = ["low", "medium", "high"];
const NO_XHIGH: readonly Effort[] = [...BASIC, "max"];

/** Models with a fast tier. Each one costs `FAST_PRICE` times the list price. Checked 2026-12-23. */
const FAST = new Set([
  "anthropic/claude-fable-5-2", "anthropic/claude-opus-5-5",
  "openai/gpt-6.2-astra", "openai/gpt-6.2-sol", "openai/gpt-6.1-sol", "openai/gpt-6-astra",
]);
const FAST_PRICE = 2;

/**
 * The settings a model accepts. OpenRouter says which efforts each of its models takes; `listed` is that answer.
 * Checked against the providers' documentation 2026-12-23.
 */
export function modelOptions({ provider, model }: Target, listed?: readonly string[]) {
  let efforts: readonly Effort[] = [];
  if (provider === "anthropic") {
    if (/^claude-opus-4-5/.test(model)) efforts = BASIC;
    else if (/^claude-(opus|sonnet)-4-6/.test(model)) efforts = NO_XHIGH;
    else if (/^claude-(opus-(4-[78]|5)|sonnet-5|haiku-5|fable|mythos-5)/.test(model)) efforts = EFFORTS;
  } else if (provider === "openai") {
    if (/^gpt-6/.test(model)) efforts = EFFORTS;
    else if (/^(gpt-5|o\d)/.test(model)) efforts = BASIC;
  } else if (provider === "google") {
    if (/^gemini-[34]/.test(model)) efforts = BASIC;
  } else if (provider === "lumo") {
    if (/^lumo-(lite|max)/.test(model)) efforts = ["medium", "high", "max"];
  } else if (provider === "mistral") {
    if (/^mistral-5/.test(model)) efforts = ["low", "high", "max"];
    else if (/^(mistral-(medium|small)|magistral)/.test(model)) efforts = ["high"];
  } else if (provider === "openrouter") {
    efforts = EFFORTS.filter((effort) => listed?.includes(effort));
  } else if (provider === "openai-compatible") {
    // The endpoint cannot be asked; this is the range the format defines everywhere.
    efforts = BASIC;
  }
  return { efforts, fast: FAST.has(`${provider}/${model}`) };
}


export const isProvider = (value: string): value is Provider => (PROVIDERS as readonly string[]).includes(value);

export const DEFAULT_NAMES: Record<Slot, string> = {
  orchestrator: "Orchestrator",
  scout: "Scout",
  builder: "Builder",
  reviewer: "Reviewer",
};

type Suggestion = { model: string; effort?: Effort };

/** Offered in the project settings, never applied by itself. The orchestrator plans, so it gets the strongest model. */
export const SUGGESTED_MODELS: Partial<Record<Provider, Record<Slot, Suggestion>>> = {
  anthropic: {
    orchestrator: { model: "claude-opus-5-6", effort: "high" },
    scout: { model: "claude-haiku-5-5" },
    builder: { model: "claude-sonnet-5-6" },
    reviewer: { model: "claude-sonnet-5-6" },
  },
  openai: {
    orchestrator: { model: "gpt-6.3-astra", effort: "high" },
    scout: { model: "gpt-6-luna" },
    builder: { model: "gpt-6.2-sol" },
    reviewer: { model: "gpt-6.2-sol" },
  },
  google: {
    orchestrator: { model: "gemini-4-carbon", effort: "high" },
    scout: { model: "gemini-3.5-flash-lite" },
    builder: { model: "gemini-4-hydrogen" },
    reviewer: { model: "gemini-4-hydrogen" },
  },
  mistral: {
    orchestrator: { model: "mistral-large-4-0" },
    scout: { model: "mistral-5-nano" },
    builder: { model: "mistral-large-4-0" },
    reviewer: { model: "mistral-large-4-0" },
  },
  lumo: {
    orchestrator: { model: "lumo-max", effort: "high" },
    scout: { model: "lumo-lite" },
    builder: { model: "lumo-max" },
    reviewer: { model: "lumo-max" },
  },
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
  google: { orchestrator: "gemini-4-hydrogen", scout: "gemini-3.5-flash-lite", builder: "gemini-4-hydrogen", reviewer: "gemini-4-hydrogen" },
  mistral: { orchestrator: "mistral-large-4-0", scout: "mistral-5-nano", builder: "mistral-large-4-0", reviewer: "mistral-large-4-0" },
  lumo: { orchestrator: "lumo-max", scout: "lumo-lite", builder: "lumo-max", reviewer: "lumo-max" },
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
  "anthropic/claude-opus-5-5": [4, 20, 0.2],
  "anthropic/claude-sonnet-5-6": [2, 10, 0.1],
  "anthropic/claude-haiku-5-5": [0.1, 0.5, 0.01],
  "openai/gpt-6.3-astra": [8, 40, 0.4],
  "openai/gpt-6.2-astra": [8, 40, 0.4],
  "openai/gpt-6-astra": [10, 50, 1],
  "openai/gpt-6.2-sol": [2, 10, 0.1],
  "openai/gpt-6.1-sol": [2, 10, 0.1],
  "openai/gpt-6.1-terra": [1, 5, 0.05],
  "openai/gpt-6-luna": [0.1, 0.5, 0.01],
  // Gemini 4 prices come from third-party lists; Google's page did not have them yet.
  "google/gemini-4-carbon": [4, 20, 0.4],
  "google/gemini-4-hydrogen": [1.5, 7.5, 0.15],
  "mistral/mistral-large-4-0": [0.7, 2.1, 0.07],
  "mistral/mistral-5-flash": [0.21, 0.6, 0.025],
  "mistral/mistral-5-nano": [0.105, 0.3, 0.0125],
  // Proton's page, checked 2026-12-26.
  "lumo/lumo-lite": [0.25, 1, 0.03],
  "lumo/lumo-max": [1.5, 5, 0.3],
};

/** Every model priced above charges this much of the input price to write to its cache. */
const CACHE_WRITE = 1.25;

export type CacheUse = { cacheReadTokens?: number; cacheWriteTokens?: number };

export function estimateCost(
  { provider, model, fast }: Target, inputTokens: number, outputTokens: number,
  { cacheReadTokens = 0, cacheWriteTokens = 0 }: CacheUse = {},
) {
  let price = PRICES[`${provider}/${model}`];
  if (!price) return null;
  // Haiku 5.5 charges more for prompts over 100,000 tokens.
  if (model === "claude-haiku-5-5" && inputTokens > 100_000) price = [0.5, 2.5, 0.05];
  const [input, output, cacheRead] = price;
  const uncached = inputTokens - cacheReadTokens - cacheWriteTokens;
  const inputCost = (uncached + cacheWriteTokens * CACHE_WRITE) * input + cacheReadTokens * cacheRead;
  const tier = fast && FAST.has(`${provider}/${model}`) ? FAST_PRICE : 1;
  return (tier * (inputCost + outputTokens * output)) / 1_000_000;
}
