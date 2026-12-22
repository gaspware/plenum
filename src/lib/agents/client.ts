import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { streamText, type AssistantModelMessage, type ModelMessage, type ToolModelMessage, type ToolSet } from "ai";

import { guardedFetch } from "./guarded-fetch";
import type { Target } from "./models";

export type ModelRequest = {
  instructions?: string;
  messages: ModelMessage[];
  /** Definitions only; the caller runs the tools. */
  tools?: ToolSet;
  maxOutputTokens: number;
  /** Set for openai-compatible. */
  baseURL?: string;
  abortSignal?: AbortSignal;
  onText?: (delta: string) => void;
};

export type ModelResponse = {
  text: string;
  toolCalls: { toolCallId: string; toolName: string; input: unknown }[];
  /** To append to the history before the tool results. */
  messages: (AssistantModelMessage | ToolModelMessage)[];
  usage: { inputTokens?: number; outputTokens?: number };
};

/** One model step. Tests pass a fake. */
export type ModelClient = (target: Target, apiKey: string, request: ModelRequest) => Promise<ModelResponse>;

function languageModel({ provider, model }: Target, apiKey: string, endpoint?: string) {
  if (provider === "openai-compatible") {
    const options = { name: provider, baseURL: endpoint!, apiKey: apiKey || undefined, fetch: guardedFetch };
    return createOpenAICompatible({ ...options, includeUsage: true })(model);
  }
  if (provider === "anthropic") return createAnthropic({ apiKey })(model);
  if (provider === "openai") return createOpenAI({ apiKey })(model);
  const baseURL = process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1";
  return createOpenAICompatible({ name: "openrouter", baseURL, apiKey, includeUsage: true })(model);
}

export const callProvider: ModelClient = async (target, apiKey, { onText, baseURL, ...request }) => {
  let failure: unknown;
  const result = streamText({
    ...request,
    model: languageModel(target, apiKey, baseURL),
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
