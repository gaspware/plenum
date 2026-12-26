
import type { Db } from "@/db";

import { isLocalProvider } from "@/lib/local/shared";

import { BlockedAddressError, guardedFetch } from "./guarded-fetch";
import { getCredential, keySources, type Credential } from "./keys";
import { EFFORTS, LUMO_URL, PROVIDERS, type Provider } from "./models";

/** What a provider answered when asked for its models. */
export type Discovery =
  /** `vision` says which models accept images, where the provider tells. */
  | { ok: true; models: string[]; vision?: Record<string, boolean>; efforts?: Record<string, string[]> }
  | { ok: false; reason: "no-key" | "rejected" | "unreachable" | "empty" | "blocked" };

export type ProviderModels = { provider: Provider; source: "yours" | "instance" | null; result: Discovery };

const TIMEOUT_MS = 8_000;
const TTL_MS = 5 * 60_000;
const OPENROUTER_URL = "https://openrouter.ai/api/v1";

type ModelList = {
  /** Google's list. */
  models?: { name?: unknown; supportedGenerationMethods?: unknown }[];
  data?: {
    capabilities?: { function_calling?: unknown; vision?: unknown };
    id?: unknown; supported_parameters?: unknown; architecture?: { input_modalities?: unknown };
    /** OpenRouter only. A null list means every effort. */
    reasoning?: { supported_efforts?: unknown };
  }[];
};

// OpenAI lists everything on the account; only these can run an agent.
const isOpenAIChat = (id: string) =>
  /^(gpt-|o\d|chatgpt-)/.test(id) && !/audio|realtime|transcribe|tts|image|search|embedding|instruct|moderation/.test(id);

/** Only the chat models: Google also lists embedding, image and speech ones. */
const googleModels = ({ models = [] }: ModelList): NonNullable<ModelList["data"]> => models.flatMap(
  ({ name, supportedGenerationMethods: methods }) => {
    const id = typeof name === "string" ? name.replace(/^models\//, "") : "";
    const chat = Array.isArray(methods) && methods.includes("generateContent");
    return chat && /^gemini-/.test(id) && !/embedding|image|tts|audio|live|transcribe|banana|robotics/.test(id) ? [{ id }] : [];
  });

function endpoints(provider: Provider, apiKey: string, baseUrl?: string) {
  const bearer: Record<string, string> = apiKey ? { authorization: `Bearer ${apiKey}` } : {};
  if (provider === "openai-compatible") return { headers: bearer, models: `${baseUrl}/models` };
  if (provider === "anthropic") {
    const headers: Record<string, string> = { "x-api-key": apiKey, "anthropic-version": "2023-06-01" };
    return { headers, models: "https://api.anthropic.com/v1/models?limit=1000" };
  }
  if (provider === "openai") return { headers: bearer, models: "https://api.openai.com/v1/models" };
  if (provider === "mistral") return { headers: bearer, models: "https://api.mistral.ai/v1/models" };
  // Lumo lists its models without a key. An empty chat request is refused with 401 for a bad one.
  if (provider === "lumo") return { headers: bearer, models: `${LUMO_URL}/models`, check: `${LUMO_URL}/chat/completions`, post: true };
  if (provider === "google") {
    const headers: Record<string, string> = { "x-goog-api-key": apiKey };
    return { headers, models: "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000" };
  }
  const base = (process.env.OPENROUTER_BASE_URL || OPENROUTER_URL).replace(/\/$/, "");
  // OpenRouter lists models without a key, so the key is checked on its own.
  return { headers: bearer, models: `${base}/models`, check: base === OPENROUTER_URL ? `${base}/key` : undefined };
}

export async function listModels(
  provider: Provider,
  apiKey: string,
  request: typeof fetch = provider === "openai-compatible" ? guardedFetch : fetch,
  baseUrl?: string,
): Promise<Discovery> {
  const { headers, models: url, check, post } = endpoints(provider, apiKey, baseUrl);
  const get = (target: string) =>
    request(target, {
      headers, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store",
      ...(post && target === check && { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: "{}" }),
    });
  try {
    for (const target of check ? [check, url] : [url]) {
      const response = await get(target);
      // Google answers 400 to a key it does not know.
      const refused = provider === "google" && response.status === 400;
      if (refused || response.status === 401 || response.status === 403) return { ok: false, reason: "rejected" };
      // The empty request is meant to fail: anything but a refusal or a server error means the key passed.
      if (!response.ok && !(post && target === check && response.status < 500)) return { ok: false, reason: "unreachable" };
      if (target !== url) continue;
      const list = (await response.json()) as ModelList;
      const data = provider === "google" ? googleModels(list) : (list.data ?? []);
      const models = [...new Set(data
        // Agents need tools; only OpenRouter says which models have them.
        .filter((m) => m.capabilities?.function_calling !== false)
        .filter((m) => !Array.isArray(m.supported_parameters) || m.supported_parameters.includes("tools"))
        .flatMap((m) => (typeof m.id === "string" ? [m.id] : []))
        .filter((id) => provider !== "openai" || isOpenAIChat(id)))]
        .sort();
      const vision = Object.fromEntries(data.flatMap((m) => {
        const inputs = m.architecture?.input_modalities;
        if (typeof m.id === "string" && typeof m.capabilities?.vision === "boolean") return [[m.id, m.capabilities.vision]];
        return typeof m.id === "string" && Array.isArray(inputs) ? [[m.id, inputs.includes("image")]] : [];
      }));
      const efforts = Object.fromEntries(data.flatMap((m) => {
        const listed = m.reasoning?.supported_efforts;
        const all = listed === null ? [...EFFORTS] : listed;
        return typeof m.id === "string" && Array.isArray(all) ? [[m.id, all.map(String)]] : [];
      }));
      if (!models.length) return { ok: false, reason: "empty" };
      return {
        ok: true, models,
        ...(Object.keys(vision).length && { vision }),
        ...(Object.keys(efforts).length && { efforts }),
      };
    }
  } catch (error) {
    // Undici wraps a refused lookup as the cause of its own error.
    const cause = error instanceof Error ? error.cause : undefined;
    if (error instanceof BlockedAddressError || cause instanceof BlockedAddressError) {
      return { ok: false, reason: "blocked" };
    }
    // Timed out, refused or not JSON. The error can quote the request, so it is not logged.
  }
  return { ok: false, reason: "unreachable" };
}

const cache = new Map<string, { expires: number; result: Discovery }>();

type Options = { refresh?: boolean; request?: typeof fetch };

/** One provider's models. Names typed for an endpoint count even when it cannot list any. */
export async function providerModels(
  provider: Provider,
  { apiKey, baseUrl, models: typed = [] }: Credential,
  { refresh = false, request }: Options = {},
): Promise<Discovery> {
  // Listed by the page on the user's PC, never fetched or cached here.
  if (isLocalProvider(provider)) return typed.length ? { ok: true, models: typed } : { ok: false, reason: "no-key" };
  const id = JSON.stringify([provider, apiKey, baseUrl]); // In memory only, so not hashed.
  const hit = cache.get(id);
  let result = !refresh && hit && hit.expires > Date.now() ? hit.result : undefined;
  if (!result) {
    result = await listModels(provider, apiKey, request, baseUrl);
    // Failures are asked again next time.
    if (result.ok) cache.set(id, { expires: Date.now() + TTL_MS, result });
    else cache.delete(id);
  }
  if (!typed.length || (!result.ok && result.reason === "blocked")) return result;
  const listed = result.ok ? result : undefined;
  return { ...listed, ok: true, models: [...new Set([...typed, ...(listed?.models ?? [])])] };
}

/** Every provider, with the models the user's key (or the instance's) can reach right now. */
export async function discoverModels(db: Db, userId: string, options: Options = {}): Promise<ProviderModels[]> {
  const sources = await keySources(db, userId);
  return Promise.all(
    PROVIDERS.map(async (provider) => {
      const source = sources[provider];
      const credential = source && (await getCredential(db, userId, provider));
      if (!credential) return { provider, source, result: { ok: false, reason: "no-key" } as const };
      return { provider, source, result: await providerModels(provider, credential, options) };
    }),
  );
}

export const countModels = (providers: ProviderModels[]) =>
  providers.reduce((total, p) => total + (p.result.ok ? p.result.models.length : 0), 0);
