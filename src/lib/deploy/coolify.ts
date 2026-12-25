/** One-click deploys through a user's Coolify instance, over its REST API. */
import { eq } from "drizzle-orm";

import type { Db } from "@/db";
import { coolifyConnections } from "@/db/schema";
import { guardedFetch } from "@/lib/agents/guarded-fetch";
import { decrypt, encrypt } from "@/lib/crypto";
import { msg } from "@/lib/i18n";

const MAX_LOG = 20_000;
const UUID = /^[a-z0-9-]{8,64}$/i;

export const isAppId = (value: string) => UUID.test(value);

/** A message that is safe to show the user. */
export class CoolifyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CoolifyError";
  }
}

export type Connection = { url: string; token: string };

export async function getConnection(db: Db, userId: string): Promise<Connection | null> {
  const [row] = await db.select().from(coolifyConnections).where(eq(coolifyConnections.userId, userId));
  return row ? { url: row.url, token: decrypt(row.token, "coolify") } : null;
}

export async function saveConnection(db: Db, userId: string, { url, token }: Connection) {
  const values = { userId, url, token: encrypt(token, "coolify") };
  await db.insert(coolifyConnections).values(values)
    .onConflictDoUpdate({ target: coolifyConnections.userId, set: values });
}

export const removeConnection = (db: Db, userId: string) =>
  db.delete(coolifyConnections).where(eq(coolifyConnections.userId, userId));

export type App = { uuid: string; name: string; status: string; url: string | null; repository: string; branch: string };
export type Deployment = { id: string; status: string; commit: string; at: string };

type Json = Record<string, unknown>;
const string = (value: unknown) => (typeof value === "string" ? value : "");

/** The deployment log is a JSON list of lines; hidden ones are Coolify's own commands. */
export function logText(logs: unknown) {
  let lines = logs;
  if (typeof logs === "string") {
    try {
      lines = JSON.parse(logs);
    } catch {
      return logs.slice(-MAX_LOG);
    }
  }
  if (!Array.isArray(lines)) return "";
  return lines.filter((line: Json) => !line?.hidden).map((line: Json) => string(line?.output)).join("\n").slice(-MAX_LOG);
}

export function coolify({ url, token }: Connection, send: typeof fetch = guardedFetch) {
  async function call<T = Json>(path: string, method = "GET"): Promise<T> {
    const response = await send(`${url.replace(/\/+$/, "")}/api/v1${path}`, {
      method, headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      signal: AbortSignal.timeout(20_000),
    }).catch((error: Error) => {
      throw new CoolifyError(error.name === "BlockedAddressError" ? error.message : msg("Could not reach Coolify."));
    });
    if (response.status === 401 || response.status === 403) {
      throw new CoolifyError(msg("Coolify refused the token. It needs the read and deploy permissions."));
    }
    if (!response.ok) throw new CoolifyError(msg(`Coolify answered ${response.status}.`));
    return (await response.json().catch(() => {
      throw new CoolifyError(msg("That address does not answer like Coolify."));
    })) as T;
  }
  const app = (a: Json): App => ({
    uuid: string(a.uuid), name: string(a.name), status: string(a.status),
    // Several domains are comma separated.
    url: string(a.fqdn).split(",").find((u) => /^https?:\/\//.test(u)) ?? null,
    repository: string(a.git_repository), branch: string(a.git_branch),
  });
  const deployment = (d: Json): Deployment => ({
    id: string(d.deployment_uuid), status: string(d.status), commit: string(d.commit).slice(0, 12), at: string(d.created_at),
  });
  return {
    apps: async () => (await call<Json[]>("/applications")).map(app),
    app: async (uuid: string) => app(await call(`/applications/${uuid}`)),
    async deploy(uuid: string) {
      const body = await call<{ deployments?: Json[] }>(`/deploy?uuid=${encodeURIComponent(uuid)}`, "POST");
      return string(body.deployments?.[0]?.deployment_uuid);
    },
    async deployments(uuid: string) {
      const body = await call<{ deployments?: Json[] }>(`/deployments/applications/${uuid}?take=5`);
      return (body.deployments ?? []).map(deployment);
    },
    async deploymentLog(id: string) {
      return logText((await call(`/deployments/${encodeURIComponent(id)}`)).logs);
    },
    async appLog(uuid: string) {
      return string((await call(`/applications/${uuid}/logs?lines=100`)).logs).slice(-MAX_LOG);
    },
  };
}
