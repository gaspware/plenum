/** The project's registry tokens. */
import { and, eq } from "drizzle-orm";

import type { Db } from "@/db";
import { registryTokens } from "@/db/schema";
import { decrypt, encrypt } from "@/lib/crypto";

import type { Registry } from "./rules";

const purpose = (projectId: string, registry: Registry) => `registry:${registry}:${projectId}`;
const where = (projectId: string, registry: Registry) =>
  and(eq(registryTokens.projectId, projectId), eq(registryTokens.registry, registry));

export async function saveToken(db: Db, projectId: string, registry: Registry, token: string) {
  const value = encrypt(token, purpose(projectId, registry));
  await db.insert(registryTokens).values({ projectId, registry, token: value })
    .onConflictDoUpdate({ target: [registryTokens.projectId, registryTokens.registry], set: { token: value } });
}

export async function removeToken(db: Db, projectId: string, registry: Registry) {
  await db.delete(registryTokens).where(where(projectId, registry));
}

/** Which registries have a token; the tokens themselves are never sent to the browser. */
export async function savedRegistries(db: Db, projectId: string) {
  const rows = await db.select({ registry: registryTokens.registry }).from(registryTokens)
    .where(eq(registryTokens.projectId, projectId));
  return rows.map((r) => r.registry);
}

export async function readToken(db: Db, projectId: string, registry: Registry) {
  const [row] = await db.select().from(registryTokens).where(where(projectId, registry));
  return row ? decrypt(row.token, purpose(projectId, registry)) : null;
}
