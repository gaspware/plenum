import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { users } from "@/db/schema";
import { normalizeEmail, verifyPassword } from "@/lib/auth/password";
import { clientAddress, mayTry } from "@/lib/auth/rate-limit";
import { firstFactor } from "@/lib/auth/sign-in";
import { appUrl, missingSignInConfig } from "@/lib/config";
import { msg } from "@/lib/i18n";

export async function POST(request: Request) {
  if (missingSignInConfig().length > 0) return new Response(msg("Sign-in is not configured"), { status: 503 });
  const form = await request.formData();
  const email = normalizeEmail(form.get("email"));
  const fail = (error: string) => NextResponse.redirect(appUrl(`/?error=${error}`), 303);
  if (!email) return fail("password");
  // Per address as well, against one password tried on many emails. Behind two proxies, people share an address.
  const address = clientAddress(request.headers);
  if (address && !mayTry(`password-from:${address}`, 50)) return fail("slow");
  if (!mayTry(`password:${email}`)) return fail("slow");
  const [user] = await getDb().select().from(users).where(eq(users.email, email));
  if (!(await verifyPassword(String(form.get("password") ?? ""), user?.passwordHash))) return fail("password");
  const response = new NextResponse(null, { status: 303 });
  const next = await firstFactor(response, user);
  if (!next) return fail("password");
  response.headers.set("Location", appUrl(next).href);
  return response;
}
