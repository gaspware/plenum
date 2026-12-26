/** The "Check" button in Settings: whether each model key and terminal agent really works. */
import { APICallError, RetryError } from "ai";

import type { Db } from "@/db";
import { isLocalProvider } from "@/lib/local/shared";

import { ProviderError } from "./call";
import { callProvider, type ModelClient } from "./client";
import { providerModels, type Discovery } from "./discovery";
import { getCredential, keySources } from "./keys";
import { PROVIDERS, type Provider } from "./models";

export type KeyProblem = Extract<Discovery, { ok: false }>["reason"] | "no-credit" | "limited" | "failed";
export type KeyCheck = { provider: Provider; model?: string; problem?: KeyProblem; detail?: string };

const TIMEOUT_MS = 30_000;

/** A small model, so that the check costs next to nothing. */
export const testModel = (models: string[]) =>
  models.find((id) => /haiku|\bmini\b|-mini|flash|small|nano/i.test(id) && !id.endsWith(":free")) ?? models[0];

function problemOf(error: unknown): KeyProblem {
  const last = RetryError.isInstance(error) ? error.lastError : error;
  if (!APICallError.isInstance(last)) return "failed";
  const { statusCode, message, responseBody = "" } = last;
  if (statusCode === 401 || statusCode === 403) return "rejected";
  if (statusCode === 402 || /insufficient|credit balance|billing/i.test(`${message} ${responseBody}`)) return "no-credit";
  return statusCode === 429 ? "limited" : "failed";
}

/** Lists each key's models, then asks one of them for a word: a listed model can still refuse to run. */
export async function checkKeys(
  db: Db, userId: string, { client = callProvider, list }: { client?: ModelClient; list?: typeof fetch } = {},
): Promise<KeyCheck[]> {
  const sources = await keySources(db, userId);
  const chosen = PROVIDERS.filter((provider) => sources[provider] && !isLocalProvider(provider));
  return Promise.all(chosen.map(async (provider): Promise<KeyCheck> => {
    const credential = (await getCredential(db, userId, provider))!;
    const found = await providerModels(provider, credential, { refresh: true, request: list });
    if (!found.ok) return { provider, problem: found.reason };
    // A typed name is what the user means to run.
    const model = credential.models?.[0] ?? testModel(found.models);
    const target = { provider, model, effort: null, fast: false };
    try {
      await client(target, credential.apiKey, {
        messages: [{ role: "user", content: "Reply with OK." }],
        maxOutputTokens: 16,
        abortSignal: AbortSignal.timeout(TIMEOUT_MS),
        baseURL: credential.baseUrl,
      });
      return { provider, model };
    } catch (error) {
      return { provider, model, problem: problemOf(error), detail: new ProviderError(target, error).message };
    }
  }));
}
