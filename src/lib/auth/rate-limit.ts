const WINDOW_MS = 15 * 60 * 1000;
const tries = new Map<string, { count: number; until: number }>();

/** Counts an attempt and says whether it may be checked. Kept in memory: Plenum runs as one process. */
export function mayTry(key: string, limit = 10, now = Date.now()) {
  if (tries.size > 10_000) for (const [k, v] of tries) if (v.until < now) tries.delete(k);
  const entry = tries.get(key);
  if (!entry || entry.until < now) {
    tries.set(key, { count: 1, until: now + WINDOW_MS });
    return true;
  }
  return ++entry.count <= limit;
}

/**
 * The client's address as the reverse proxy saw it: the last `X-Forwarded-For` entry. A client that
 * reaches Plenum directly can make it up, so only limit by it on top of another limit.
 */
export const clientAddress = (headers: Headers) => headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || null;
