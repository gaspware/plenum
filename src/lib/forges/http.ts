import { GitHubAuthError } from "@/lib/github";
import { GitHubRequestError } from "@/lib/github-app";

import { FORGE_NAMES, requireForge, type OtherForge } from "./config";

/**
 * A forge's refusal of a stored token. It is a `GitHubAuthError`, so that the same handling applies,
 * and says which forge, so that only that connection is dropped.
 */
export class ForgeAuthError extends GitHubAuthError {
  constructor(public forge: OtherForge) {
    super(`${FORGE_NAMES[forge]} rejected the token`);
  }
}

export type Request = { method?: string; body?: object; text?: boolean };

/** One API request. Errors reuse GitHub's classes, which every caller already handles. */
export async function forgeRequest(forge: OtherForge, path: string, token: string, init: Request = {}) {
  const root = forge === "gitlab" ? "/api/v4" : "/api/v1";
  const response = await fetch(`${requireForge(forge).url}${root}${path}`, {
    method: init.method,
    body: init.body && JSON.stringify(init.body),
    signal: AbortSignal.timeout(10_000),
    headers: {
      Authorization: `Bearer ${token}`,
      "User-Agent": "Plenum",
      ...(init.body && { "Content-Type": "application/json" }),
    },
  });
  if (response.status === 401) throw new ForgeAuthError(forge);
  if (!response.ok) {
    const detail = await response.json().catch(() => null);
    const reason = detail?.message ?? detail?.error ?? path;
    throw new GitHubRequestError(
      `${FORGE_NAMES[forge]} request failed: ${response.status} ${typeof reason === "string" ? reason : JSON.stringify(reason)}`,
    );
  }
  if (response.status === 204) return undefined;
  return init.text ? response.text() : response.json().catch(() => undefined);
}

/** Every page of a list. `limit` must not exceed what the forge returns at once. */
export async function allPages<T>(forge: OtherForge, path: string, token: string, limit: number): Promise<T[]> {
  const items: T[] = [];
  const size = forge === "gitlab" ? "per_page" : "limit";
  for (let page = 1; ; page++) {
    const batch: T[] = await forgeRequest(forge, `${path}${path.includes("?") ? "&" : "?"}${size}=${limit}&page=${page}`, token);
    items.push(...batch);
    if (batch.length < limit) return items;
  }
}

/** `null` instead of a 404. */
export async function optional<T>(request: Promise<T>): Promise<T | null> {
  try {
    return await request;
  } catch (error) {
    if (error instanceof GitHubRequestError && /: 404 /.test(error.message)) return null;
    throw error;
  }
}
