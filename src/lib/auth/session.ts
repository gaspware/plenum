import { and, eq, gt } from "drizzle-orm";

import type { Db } from "@/db";
import { sessions, users } from "@/db/schema";
import { decrypt, encrypt } from "@/lib/crypto";

/** On https, `__Host-` stops a sibling domain, such as the preview's, from setting or replacing a cookie. */
export const hostCookie = (name: string) => (process.env.APP_URL?.startsWith("https://") ? `__Host-${name}` : name);

export const SESSION_COOKIE = hostCookie("plenum_session");
const SESSION_SECONDS = 30 * 24 * 60 * 60;

export function cookieOptions(maxAge = SESSION_SECONDS) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.APP_URL?.startsWith("https://") ?? false,
    path: "/",
    maxAge,
  };
}

/** Returns the cookie value: the session id, encrypted, so database contents alone cannot forge it. */
export async function createSession(db: Db, userId: string) {
  const expiresAt = new Date(Date.now() + SESSION_SECONDS * 1000);
  const [{ id }] = await db.insert(sessions).values({ userId, expiresAt }).returning({ id: sessions.id });
  return encrypt(id, "session");
}

function sessionId(cookie: string) {
  try {
    return decrypt(cookie, "session");
  } catch {
    return null;
  }
}

export async function findSessionUser(db: Db, cookie: string) {
  const id = sessionId(cookie);
  if (!id) return null;
  const [row] = await db.select({ user: users }).from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.id, id), gt(sessions.expiresAt, new Date())));
  return row?.user ?? null;
}

export async function deleteSession(db: Db, cookie: string) {
  const id = sessionId(cookie);
  if (id) await db.delete(sessions).where(eq(sessions.id, id));
}
