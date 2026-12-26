import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { createOwner, isSetupCode } from "@/lib/auth/accounts";
import { normalizeEmail, validPassword } from "@/lib/auth/password";
import { mayTry } from "@/lib/auth/rate-limit";
import { startSession } from "@/lib/auth/sign-in";
import { appUrl, missingSignInConfig } from "@/lib/config";
import { msg } from "@/lib/i18n";

/** Creates the owner's email account on a new server. */
export async function POST(request: Request) {
  if (missingSignInConfig().length > 0) return new Response(msg("Sign-in is not configured"), { status: 503 });
  const form = await request.formData();
  const fail = (error: string) => NextResponse.redirect(appUrl(`/setup?error=${error}`), 303);
  if (!mayTry("setup")) return fail("slow");
  if (!isSetupCode(String(form.get("code") ?? ""))) return fail("code");
  const email = normalizeEmail(form.get("email"));
  const password = form.get("password");
  if (!email || !validPassword(password)) return fail("invalid");
  const owner = await createOwner(getDb(), email, password);
  if (!owner) return NextResponse.redirect(appUrl("/"), 303);
  const response = NextResponse.redirect(appUrl("/setup"), 303);
  await startSession(response, owner);
  return response;
}
