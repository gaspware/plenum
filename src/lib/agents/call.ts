import type { ModelMessage } from "ai";

import type { Db } from "@/db";

import { releaseCall, reserveCall, settleCall } from "./budget";
import { callProvider, type ModelClient, type ModelRequest, type ModelResponse } from "./client";
import { getModelKey } from "./keys";
import type { Slot, Target } from "./models";
import { redact, redactDeep } from "./redact";
import { getAgentSlots } from "./slots";

export const MAX_OUTPUT_TOKENS = 8_000;

export class MissingKeyError extends Error {
  constructor(agent: string, provider: string) {
    super(`${agent} has no API key for ${provider}. Add one in account settings.`);
    this.name = "MissingKeyError";
  }
}

export class ProviderError extends Error {
  constructor(target: Target, cause: unknown) {
    const message = cause instanceof Error ? cause.message : String(cause);
    super(`${target.provider}/${target.model} failed: ${redact(message)}`);
    this.name = "ProviderError";
  }
}

export type AgentCall = Omit<ModelRequest, "maxOutputTokens"> & {
  maxOutputTokens?: number;
  projectId: string;
  userId: string;
  runId: string;
  slot: Slot;
  /** The first model failed and `to` is being tried. Text already streamed should be discarded. */
  onRetry?: (failed: ProviderError, to: Target) => void;
};

/** Assistant messages came from the model and may be signed, so they are not rewritten. */
const redactMessages = (messages: ModelMessage[]) =>
  messages.map((message) => (message.role === "assistant" ? message : redactDeep(message)));

/** The only way to reach a model: redacts, enforces budgets, records usage, retries once. */
export async function callAgent(db: Db, call: AgentCall, client: ModelClient = callProvider) {
  const { projectId, userId, runId, slot, onRetry, ...rest } = call;
  const request: ModelRequest = {
    ...rest,
    instructions: rest.instructions && redact(rest.instructions),
    messages: redactMessages(rest.messages),
    maxOutputTokens: rest.maxOutputTokens ?? MAX_OUTPUT_TOKENS,
  };
  // About four characters per token. Replaced by the provider's count after the call.
  const inputEstimate = Math.ceil(
    JSON.stringify([request.instructions, request.messages, request.tools]).length / 4,
  );

  async function attempt(target: Target, apiKey: string): Promise<ModelResponse & { target: Target }> {
    request.abortSignal?.throwIfAborted();
    const id = await reserveCall(db, {
      ...target, projectId, runId, slot, inputTokens: inputEstimate, outputTokens: request.maxOutputTokens,
    });
    let streamed = false;
    try {
      const response = await client(target, apiKey, {
        ...request,
        onText: (delta) => {
          streamed = true;
          request.onText?.(delta);
        },
      });
      const { inputTokens = inputEstimate, outputTokens = request.maxOutputTokens } = response.usage;
      await settleCall(db, id, target, inputTokens, outputTokens);
      return { ...response, target };
    } catch (error) {
      // A stopped or half-finished call may be billed, so its estimate stays.
      if (request.abortSignal?.aborted) throw error;
      if (!streamed) await releaseCall(db, id);
      throw new ProviderError(target, error);
    }
  }

  const slots = await getAgentSlots(db, projectId, userId);
  const agent = slots.find((s) => s.slot === slot)!;
  const primary: Target = { provider: agent.provider, model: agent.model };
  const apiKey = await getModelKey(db, userId, primary.provider);
  if (!apiKey) throw new MissingKeyError(agent.name, primary.provider);

  try {
    return await attempt(primary, apiKey);
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    for (const { provider, model } of slots) {
      if (provider === primary.provider && model === primary.model) continue;
      const otherKey = await getModelKey(db, userId, provider);
      if (!otherKey) continue;
      onRetry?.(error, { provider, model });
      return await attempt({ provider, model }, otherKey);
    }
    throw error;
  }
}
