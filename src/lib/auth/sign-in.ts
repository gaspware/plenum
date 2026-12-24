/** What happens after someone has proved who they are. */
import type { NextResponse } from "next/server";

import { getDb } from "@/db";
import { allowedLogins } from "@/lib/config";
import { decrypt, encrypt } from "@/lib/crypto";

import { hasAccess, type User } from "./access";
import { cookieOptions, createSession, hostCookie, SESSION_COOKIE } from "./session";

export const PENDING_COOKIE = hostCookie("plenum_second_factor");
const PENDING_SECONDS = 5 * 60;

/** The user who passed the first factor, while the cookie lasts. */
export function pendingUserId(cookie: string | undefined, now = Date.now()) {
  if (!cookie) return null;
  try {
    const { userId, expires } = JSON.parse(decrypt(cookie, "second-factor"));
    return expires > now ? (userId as string) : null;
  } catch {
    return null;
  }
}

/** Sets the session cookie and returns where to go next. */
export async function startSession(response: NextResponse, user: User, next = "/") {
  response.cookies.set(SESSION_COOKIE, await createSession(getDb(), user.id), cookieOptions());
  response.cookies.set(PENDING_COOKIE, "", cookieOptions(0));
  return next;
}

/**
 * After a password or provider sign-in: a session, or the second step for someone with two-factor on.
 * Null when the user no longer has access.
 */
export async function firstFactor(response: NextResponse, user: User) {
  if (!(await hasAccess(getDb(), user, allowedLogins()))) return null;
  if (!user.totpEnabledAt) return startSession(response, user);
  const value = encrypt(JSON.stringify({ userId: user.id, expires: Date.now() + PENDING_SECONDS * 1000 }), "second-factor");
  response.cookies.set(PENDING_COOKIE, value, cookieOptions(PENDING_SECONDS));
  return "/signin/verify";
}
