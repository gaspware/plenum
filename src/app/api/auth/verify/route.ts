import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";

import { getDb } from "@/db";
import { users } from "@/db/schema";
import { mayTry } from "@/lib/auth/rate-limit";
import { PENDING_COOKIE, pendingUserId, startSession } from "@/lib/auth/sign-in";
import { spendSecondFactor } from "@/lib/auth/two-factor";
import { appUrl } from "@/lib/config";

export async function POST(request: NextRequest) {
  const back = (path: string) => NextResponse.redirect(appUrl(path), 303);
  const userId = pendingUserId(request.cookies.get(PENDING_COOKIE)?.value);
  if (!userId) return back("/?error=expired");
  if (!mayTry(`code:${userId}`)) return back("/signin/verify?error=slow");
  const code = String((await request.formData()).get("code") ?? "");
  const db = getDb();
  if (!(await spendSecondFactor(db, userId, code))) return back("/signin/verify?error=code");
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  const response = back("/");
  await startSession(response, user);
  return response;
}
