import { APICallError, RetryError, type ModelMessage } from "ai";
import { eq } from "drizzle-orm";

import type { Db } from "@/db";
import { projects } from "@/db/schema";
import type { Attachment } from "@/lib/images";
import { imageTokens } from "@/lib/images/shared";
import { projectEnv } from "@/lib/variables";
import { hasLocalModel, localFetch, LocalUnavailableError, waitForLocalModel } from "@/lib/local/relay";
import { isLocalProvider } from "@/lib/local/shared";
import { scrubDeep, type Scrub } from "@/lib/variables/scrub";

import { releaseCall, reserveCall, settleCall } from "./budget";
import { callProvider, type ModelClient, type ModelRequest, type ModelResponse } from "./client";
import { getCredential, type Credential } from "./keys";
import type { Effort, Slot, Target } from "./models";
import { redact, redactDeep } from "./redact";
import { getAgentSlots } from "./slots";
import { visionOf } from "./vision";

export const MAX_OUTPUT_TOKENS = 8_000;
/** Reasoning counts against the output limit, so more effort needs more room. */
const EFFORT_OUTPUT_TOKENS: Partial<Record<Effort, number>> = { high: 16_000, xhigh: 32_000, max: 32_000 };

export class MissingKeyError extends Error {
  constructor(agent: string, provider: string) {
    super(`${agent} has no API key for ${provider}. Add one in account settings.`);
    this.name = "MissingKeyError";
  }
}

const MAX_REASON = 500;

/** The SDK's message, plus the status and the upstream reason that OpenRouter puts in the response body. */
function describe(cause: unknown) {
  const error = RetryError.isInstance(cause) ? cause.lastError : cause;
  const message = cause instanceof Error ? cause.message : String(cause);
  if (!APICallError.isInstance(error)) return redact(message);
  let metadata: { provider_name?: unknown; raw?: unknown } | undefined;
  try {
    metadata = JSON.parse(error.responseBody ?? "").error.metadata;
  } catch {
    // Not every provider answers with JSON; the message and status still say something.
  }
  const { provider_name: upstream, raw } = metadata ?? {};
  const reason = raw && redact(typeof raw === "string" ? raw : JSON.stringify(raw)).slice(0, MAX_REASON);
  const details = [error.statusCode && `HTTP ${error.statusCode}`, upstream].filter(Boolean).join(", ");
  return `${redact(message)}${details && ` (${details})`}${reason ? `: ${reason}` : ""}`;
}

export class ProviderError extends Error {
  constructor(target: Target, cause: unknown) {
    super(`${target.provider}/${target.model} failed: ${describe(cause)}`);
    this.name = "ProviderError";
  }
}

export type AgentCall = Omit<ModelRequest, "maxOutputTokens"> & {
  maxOutputTokens?: number;
  projectId: string;
  userId: string;
  runId: string;
  slot: Slot;
  /** For a call outside any project, such as a quick chat: `projectId` then only groups its usage. */
  account?: { userId: string; repository: string };
  /** Used instead of the slot's own model. */
  target?: Target;
  /** No other model may answer for `target`, as when two models are compared. */
  pinned?: boolean;
  /** Tried first if `target` fails, before the backup models. */
  fallback?: Target;
  /** This run's images, put where the messages refer to them if the model can see. */
  images?: Attachment[];
  /** The first model failed and `to` is being tried. Text already streamed should be discarded. */
  onRetry?: (failed: ProviderError, to: Target) => void;
  /**
   * The page serving a local model is gone. With this set the call waits for it and starts over, so text
   * already streamed should be discarded; without it the call fails.
   */
  onWait?: () => void | Promise<void>;
};

/**
 * Assistant messages came from the model and may be signed, so only the project's own secrets are removed
 * from them. A signed part that held one is dropped, as a changed one would be rejected.
 */
const redactMessages = (messages: ModelMessage[], scrub: Scrub) =>
  messages.map((message): ModelMessage => {
    if (message.role !== "assistant") return redactDeep(scrubDeep(message, scrub));
    if (typeof message.content === "string") return { ...message, content: scrub(message.content) };
    const content = message.content.flatMap((part) => {
      const scrubbed = scrubDeep(part, scrub);
      return part.type === "reasoning" && scrubbed !== part ? [] : [scrubbed];
    });
    return { ...message, content };
  });

/** Swaps references for pixels. Done after redaction, which must not rewrite image data. */
function showImages(messages: ModelMessage[], images: Attachment[]) {
  let tokens = 0;
  const shown = messages.map((message): ModelMessage => {
    if (message.role !== "user" || typeof message.content === "string") return message;
    const content = message.content.flatMap((part) => {
      const id = part.type === "text" ? part.providerOptions?.plenum?.imageId : undefined;
      const image = images.find((i) => i.id === id);
      if (!image) return [part];
      tokens += imageTokens(image);
      return [
        { type: "text" as const, text: `[Image "${image.name}"]` },
        { type: "file" as const, data: image.data, mediaType: image.mediaType },
      ];
    });
    return { ...message, content };
  });
  return { messages: shown, tokens };
}

/** The only way to reach a model: redacts, enforces budgets, records usage, falls back when a model fails. */
export async function callAgent(db: Db, call: AgentCall, client: ModelClient = callProvider) {
  const { projectId, userId, runId, slot, target: chosen, pinned, fallback, onRetry, onWait, images = [], account, ...rest } = call;
  const { scrub } = await projectEnv(db, projectId);
  const request: ModelRequest = {
    ...rest,
    instructions: rest.instructions && redact(scrub(rest.instructions)),
    messages: redactMessages(rest.messages, scrub),
    maxOutputTokens: rest.maxOutputTokens ?? MAX_OUTPUT_TOKENS,
  };
  // A caller with its own limit wants a short answer, which high effort would use up on reasoning.
  const short = rest.maxOutputTokens !== undefined;
  // About four characters per token. Replaced by the provider's count after the call.
  const inputEstimate = Math.ceil(
    JSON.stringify([request.instructions, request.messages, request.tools]).length / 4,
  );

  async function attempt(target: Target, { apiKey, baseUrl }: Credential): Promise<ModelResponse & { target: Target }> {
    request.abortSignal?.throwIfAborted();
    if (short) target = { ...target, effort: null };
    const maxOutputTokens = short
      ? request.maxOutputTokens
      : (target.effort && EFFORT_OUTPUT_TOKENS[target.effort]) || request.maxOutputTokens;
    // A fallback model may not see images, and then gets only the references.
    const sees = images.length > 0 && (await visionOf(target, { apiKey, baseUrl })) !== false;
    const shown = showImages(request.messages, sees ? images : []);
    const estimate = inputEstimate + shown.tokens;
    const id = await reserveCall(db, {
      ...target, projectId, runId, slot, account, inputTokens: estimate, outputTokens: maxOutputTokens,
    });
    let streamed = false;
    let lost = false;
    const { provider } = target;
    try {
      const response = await client(target, apiKey, {
        ...request,
        maxOutputTokens,
        messages: shown.messages,
        baseURL: baseUrl,
        fetch: isLocalProvider(provider) ? localFetch(userId, provider, () => (lost = true)) : undefined,
        onText: (delta) => {
          streamed = true;
          request.onText?.(delta);
        },
      });
      const { inputTokens = estimate, outputTokens = maxOutputTokens, inputTokenDetails } = response.usage;
      await settleCall(db, id, target, inputTokens, outputTokens, inputTokenDetails);
      return { ...response, target };
    } catch (error) {
      // A stopped or half-finished call may be billed, so its estimate stays.
      if (request.abortSignal?.aborted) throw error;
      if (!streamed) await releaseCall(db, id);
      if (lost) throw new LocalUnavailableError();
      throw new ProviderError(target, error);
    }
  }

  /** A local model is waited for rather than replaced. */
  async function reach(target: Target, credential: Credential) {
    const { provider, model } = target;
    if (!isLocalProvider(provider)) return attempt(target, credential);
    for (;;) {
      if (!hasLocalModel(userId, provider, model)) {
        if (!onWait) throw new LocalUnavailableError();
        await onWait();
        await waitForLocalModel(userId, provider, model, request.abortSignal);
      }
      try {
        return await attempt(target, credential);
      } catch (error) {
        if (!(error instanceof LocalUnavailableError)) throw error;
      }
    }
  }

  const slots = await getAgentSlots(db, projectId, userId);
  const agent = slots.find((s) => s.slot === slot)!;
  const { provider, model, effort, fast } = agent;
  const primary: Target = chosen ?? { provider, model, effort, fast };
  const credential = await getCredential(db, userId, primary.provider);
  if (!credential) throw new MissingKeyError(agent.name, primary.provider);

  let failed: ProviderError;
  try {
    return await reach(primary, credential);
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    failed = error;
  }
  if (pinned) throw failed;

  const [project] = await db.select({ backups: projects.backupModels }).from(projects).where(eq(projects.id, projectId));
  const tried = new Set([`${primary.provider}/${primary.model}`]);
  /** A target that can be called now and has not been, with its key. */
  async function usable({ provider, model }: Target) {
    if (tried.has(`${provider}/${model}`)) return null;
    if (isLocalProvider(provider) && !hasLocalModel(userId, provider, model)) return null;
    return getCredential(db, userId, provider);
  }
  async function retry(target: Target, credential: Credential) {
    tried.add(`${target.provider}/${target.model}`);
    onRetry?.(failed, target);
    try {
      return await reach(target, credential);
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
      failed = error;
    }
  }

  // The caller's fallback, the project's backup models in order, then one of the other agents' models.
  for (const backup of [...(fallback ? [fallback] : []), ...(project?.backups ?? [])]) {
    const other = await usable(backup);
    const response = other && (await retry(backup, other));
    if (response) return response;
  }
  for (const { provider, model, effort, fast } of slots) {
    const other = await usable({ provider, model });
    if (!other) continue;
    const response = await retry({ provider, model, effort, fast }, other);
    if (response) return response;
    break;
  }
  throw failed;
}
