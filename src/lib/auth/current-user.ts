import { cookies } from "next/headers";

import { getDb } from "@/db";
import { allowedLogins, missingSignInConfig } from "@/lib/config";

import { hasAccess } from "./access";
import { findSessionUser, SESSION_COOKIE } from "./session";

/** The signed-in user, or null. Every protected page and route goes through this. */
export async function getCurrentUser() {
  const cookie = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!cookie || missingSignInConfig().length > 0) return null;
  const db = getDb();
  const user = await findSessionUser(db, cookie);
  return user && (await hasAccess(db, user, allowedLogins())) ? user : null;
}

/** The signed-in user if they own this instance, or null. */
export async function getOwner() {
  const user = await getCurrentUser();
  return user?.role === "owner" ? user : null;
}
