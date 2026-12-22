import { and, eq } from "drizzle-orm";

import type { Db } from "@/db";
import { modelKeys } from "@/db/schema";
import { decrypt, encrypt } from "@/lib/crypto";

import { PROVIDERS, type Provider } from "./models";

type Env = Record<string, string | undefined>;

const ENV_NAMES: Partial<Record<Provider, string>> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
};

const purpose = (userId: string, provider: Provider) => `model-key:${userId}:${provider}`;

export async function saveModelKey(db: Db, userId: string, provider: Provider, key: string) {
  const apiKey = encrypt(key, purpose(userId, provider));
  await db.insert(modelKeys).values({ userId, provider, apiKey })
    .onConflictDoUpdate({ target: [modelKeys.userId, modelKeys.provider], set: { apiKey } });
}

export type Credential = { apiKey: string; baseUrl?: string; models?: string[] };

export async function saveEndpoint(
  db: Db, userId: string, { baseUrl, key, models }: { baseUrl: string; key: string; models: string[] },
) {
  const provider = "openai-compatible";
  const saved = await getCredential(db, userId, provider);
  // A blank field keeps the saved key, but never sends it to another host.
  const kept = saved?.baseUrl && new URL(saved.baseUrl).origin === new URL(baseUrl).origin ? saved.apiKey : "";
  const values = { apiKey: encrypt(key || kept, purpose(userId, provider)), baseUrl, models };
  await db.insert(modelKeys).values({ userId, provider, ...values })
    .onConflictDoUpdate({ target: [modelKeys.userId, modelKeys.provider], set: values });
}

export async function deleteModelKey(db: Db, userId: string, provider: Provider) {
  await db.delete(modelKeys).where(and(eq(modelKeys.userId, userId), eq(modelKeys.provider, provider)));
}

/** What a call needs: the user's own key, else the instance key. Server only. */
export async function getCredential(
  db: Db, userId: string, provider: Provider, env: Env = process.env,
): Promise<Credential | null> {
  const [row] = await db.select().from(modelKeys)
    .where(and(eq(modelKeys.userId, userId), eq(modelKeys.provider, provider)));
  if (!row) {
    const apiKey = env[ENV_NAMES[provider] ?? ""];
    return apiKey ? { apiKey } : null;
  }
  const apiKey = decrypt(row.apiKey, purpose(userId, provider));
  return row.baseUrl ? { apiKey, baseUrl: row.baseUrl, models: row.models } : { apiKey };
}

/** Where each provider's key comes from. Safe to show: it holds no key material. */
export async function keySources(db: Db, userId: string, env: Env = process.env) {
  const rows = await db.select({ provider: modelKeys.provider }).from(modelKeys).where(eq(modelKeys.userId, userId));
  const own = new Set(rows.map((row) => row.provider));
  return Object.fromEntries(
    PROVIDERS.map((p) => [p, own.has(p) ? "yours" : env[ENV_NAMES[p] ?? ""] ? "instance" : null]),
  ) as Record<Provider, "yours" | "instance" | null>;
}
