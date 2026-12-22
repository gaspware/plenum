import { createHash } from "node:crypto";

import type { Db } from "@/db";

import { getModelKey, keySources } from "./keys";
import { PROVIDERS, type Provider } from "./models";

/** What a provider answered when asked for its models. */
export type Discovery =
  | { ok: true; models: string[] }
  | { ok: false; reason: "no-key" | "rejected" | "unreachable" | "empty" };

export type ProviderModels = { provider: Provider; source: "yours" | "instance" | null; result: Discovery };

const TIMEOUT_MS = 8_000;
const TTL_MS = 5 * 60_000;
const OPENROUTER_URL = "https://openrouter.ai/api/v1";

type ModelList = { data?: { id?: unknown; supported_parameters?: unknown }[] };

// OpenAI lists everything on the account; only these can run an agent.
const isOpenAIChat = (id: string) =>
  /^(gpt-|o\d|chatgpt-)/.test(id) && !/audio|realtime|transcribe|tts|image|search|embedding|instruct|moderation/.test(id);

function endpoints(provider: Provider, apiKey: string) {
  const bearer: Record<string, string> = { authorization: `Bearer ${apiKey}` };
  if (provider === "anthropic") {
    const headers: Record<string, string> = { "x-api-key": apiKey, "anthropic-version": "2023-06-01" };
    return { headers, models: "https://api.anthropic.com/v1/models?limit=1000" };
  }
  if (provider === "openai") return { headers: bearer, models: "https://api.openai.com/v1/models" };
  const base = (process.env.OPENROUTER_BASE_URL || OPENROUTER_URL).replace(/\/$/, "");
  // OpenRouter lists models without a key, so the key is checked on its own.
  return { headers: bearer, models: `${base}/models`, check: base === OPENROUTER_URL ? `${base}/key` : undefined };
}

export async function listModels(provider: Provider, apiKey: string, request: typeof fetch = fetch): Promise<Discovery> {
  const { headers, models: url, check } = endpoints(provider, apiKey);
  const get = (target: string) =>
    request(target, { headers, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
  try {
    for (const target of check ? [check, url] : [url]) {
      const response = await get(target);
      if (response.status === 401 || response.status === 403) return { ok: false, reason: "rejected" };
      if (!response.ok) return { ok: false, reason: "unreachable" };
      if (target !== url) continue;
      const { data = [] } = (await response.json()) as ModelList;
      const models = data
        // Agents need tools; only OpenRouter says which models have them.
        .filter((m) => !Array.isArray(m.supported_parameters) || m.supported_parameters.includes("tools"))
        .flatMap((m) => (typeof m.id === "string" ? [m.id] : []))
        .filter((id) => provider !== "openai" || isOpenAIChat(id))
        .sort();
      return models.length ? { ok: true, models } : { ok: false, reason: "empty" };
    }
  } catch {
    // Timed out, refused or not JSON. The error can quote the request, so it is not logged.
  }
  return { ok: false, reason: "unreachable" };
}

const cache = new Map<string, { expires: number; result: Discovery }>();

/** Every provider, with the models the user's key (or the instance's) can reach right now. */
export async function discoverModels(
  db: Db,
  userId: string,
  { refresh = false, request = fetch }: { refresh?: boolean; request?: typeof fetch } = {},
): Promise<ProviderModels[]> {
  const sources = await keySources(db, userId);
  return Promise.all(
    PROVIDERS.map(async (provider) => {
      const source = sources[provider];
      const apiKey = source && (await getModelKey(db, userId, provider));
      if (!apiKey) return { provider, source, result: { ok: false, reason: "no-key" } as const };
      const id = `${provider}:${createHash("sha256").update(apiKey).digest("hex")}`;
      const hit = cache.get(id);
      if (!refresh && hit && hit.expires > Date.now()) return { provider, source, result: hit.result };
      const result = await listModels(provider, apiKey, request);
      // Failures are asked again next time.
      if (result.ok) cache.set(id, { expires: Date.now() + TTL_MS, result });
      else cache.delete(id);
      return { provider, source, result };
    }),
  );
}

export const countModels = (providers: ProviderModels[]) =>
  providers.reduce((total, p) => total + (p.result.ok ? p.result.models.length : 0), 0);
