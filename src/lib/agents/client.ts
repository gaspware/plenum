import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogle } from "@ai-sdk/google";
import { createMistral } from "@ai-sdk/mistral";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import {
  streamText, type AssistantModelMessage, type ModelMessage, type SystemModelMessage, type ToolModelMessage,
  type ToolSet,
} from "ai";

import { isLocalProvider, LOCAL_URLS } from "@/lib/local/shared";

import { guardedFetch } from "./guarded-fetch";
import { LUMO_URL, type CacheUse, type Target } from "./models";

export type ModelRequest = {
  instructions?: string;
  messages: ModelMessage[];
  /** Definitions only; the caller runs the tools. */
  tools?: ToolSet;
  maxOutputTokens: number;
  /** Set for openai-compatible. */
  baseURL?: string;
  abortSignal?: AbortSignal;
  /** Set when later calls resend the start of this one, so that writing it to the provider's cache pays off. */
  cache?: boolean;
  /** Set for local models: the request is made by a page on the user's PC. */
  fetch?: typeof fetch;
  onText?: (delta: string) => void;
};

export type ModelResponse = {
  text: string;
  toolCalls: { toolCallId: string; toolName: string; input: unknown }[];
  /** To append to the history before the tool results. */
  messages: (AssistantModelMessage | ToolModelMessage)[];
  /** inputTokens includes what was read from and written to the cache. */
  usage: { inputTokens?: number; outputTokens?: number; inputTokenDetails?: CacheUse };
};

/** One model step. Tests pass a fake. */
export type ModelClient = (target: Target, apiKey: string, request: ModelRequest) => Promise<ModelResponse>;

function languageModel({ provider, model }: Target, apiKey: string, endpoint?: string, relay?: typeof fetch) {
  if (isLocalProvider(provider)) {
    // The address is a placeholder: the page decides where the request goes.
    return createOpenAICompatible({ name: provider, baseURL: LOCAL_URLS[provider], fetch: relay!, includeUsage: true })(model);
  }
  if (provider === "openai-compatible") {
    const options = { name: provider, baseURL: endpoint!, apiKey: apiKey || undefined, fetch: guardedFetch };
    return createOpenAICompatible({ ...options, includeUsage: true })(model);
  }
  if (provider === "anthropic") return createAnthropic({ apiKey })(model);
  if (provider === "openai") return createOpenAI({ apiKey })(model);
  if (provider === "google") return createGoogle({ apiKey })(model);
  if (provider === "mistral") return createMistral({ apiKey })(model);
  if (provider === "lumo") return createOpenAICompatible({ name: "lumo", baseURL: LUMO_URL, apiKey, includeUsage: true })(model);
  const baseURL = process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1";
  return createOpenAICompatible({ name: "openrouter", baseURL, apiKey, includeUsage: true })(model);
}

const EPHEMERAL = { type: "ephemeral" } as const;
/** From GPT-5.6 on, writing to the cache costs extra. */
const PAID_CACHE_WRITES = /^gpt-(5\.[6-9]|[6-9])/;

/**
 * Claude models cache only when asked. OpenAI caches unasked, so there it is switched off for calls that
 * are never resent. Other endpoints cache on their own or not at all.
 */
type Caching = { providerOptions?: SystemModelMessage["providerOptions"]; instructions?: SystemModelMessage };

function caching({ provider, model }: Target, cache?: boolean, instructions?: string): Caching {
  if (provider === "openai" && !cache && PAID_CACHE_WRITES.test(model)) {
    return { providerOptions: { openai: { promptCacheOptions: { mode: "explicit" } } } };
  }
  if (!cache) return {};
  if (provider === "openrouter" && /^~?anthropic\//.test(model)) {
    return { providerOptions: { openrouter: { cache_control: EPHEMERAL } } };
  }
  if (provider !== "anthropic") return {};
  const providerOptions = { anthropic: { cacheControl: EPHEMERAL } };
  return {
    // Follows the newest message.
    providerOptions,
    // A second mark, so that an agent's next conversation reuses its tools and instructions.
    ...(instructions && { instructions: { role: "system" as const, content: instructions, providerOptions } }),
  };
}

/** The agent's effort and speed, in each provider's own words. */
function tuning({ provider, effort, fast }: Target): Record<string, string | { effort: string } | { thinkingLevel: string }> {
  if (provider === "anthropic") return { ...(effort && { effort }), ...(fast && { speed: "fast" }) };
  if (provider === "openai") return { ...(effort && { reasoningEffort: effort }), ...(fast && { serviceTier: "fast" }) };
  if (!effort || isLocalProvider(provider)) return {};
  if (provider === "google") return { thinkingConfig: { thinkingLevel: effort } };
  return provider === "openrouter" ? { reasoning: { effort } } : { reasoningEffort: effort };
}

export const callProvider: ModelClient = async (target, apiKey, { onText, baseURL, cache, fetch: relay, ...request }) => {
  let failure: unknown;
  const cached = caching(target, cache, request.instructions);
  const own = tuning(target);
  const result = streamText({
    ...request,
    ...cached,
    ...(Object.keys(own).length > 0 && {
      providerOptions: {
        ...cached.providerOptions,
        [target.provider]: { ...cached.providerOptions?.[target.provider], ...own },
      },
    }),
    model: languageModel(target, apiKey, baseURL, relay),
    // The default logs the whole error, which can quote the prompt.
    onError: ({ error }) => void (failure = error),
  });
  for await (const delta of result.textStream) onText?.(delta);
  if (failure) throw failure;
  request.abortSignal?.throwIfAborted();
  const [text, toolCalls, messages, usage] = await Promise.all([
    result.text, result.toolCalls, result.responseMessages, result.usage,
  ]);
  return { text, toolCalls, messages, usage };
};
