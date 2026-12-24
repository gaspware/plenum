import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { users } from "@/db/schema";
import { normalizeEmail, verifyPassword } from "@/lib/auth/password";
import { mayTry } from "@/lib/auth/rate-limit";
import { firstFactor } from "@/lib/auth/sign-in";
import { appUrl, missingSignInConfig } from "@/lib/config";

export async function POST(request: Request) {
  if (missingSignInConfig().length > 0) return new Response("Sign-in is not configured", { status: 503 });
  const form = await request.formData();
  const email = normalizeEmail(form.get("email"));
  const fail = (error: string) => NextResponse.redirect(appUrl(`/?error=${error}`), 303);
  if (!email) return fail("password");
  if (!mayTry(`password:${email}`)) return fail("slow");
  const [user] = await getDb().select().from(users).where(eq(users.email, email));
  if (!(await verifyPassword(String(form.get("password") ?? ""), user?.passwordHash))) return fail("password");
  const response = new NextResponse(null, { status: 303 });
  const next = await firstFactor(response, user);
  if (!next) return fail("password");
  response.headers.set("Location", appUrl(next).href);
  return response;
}
