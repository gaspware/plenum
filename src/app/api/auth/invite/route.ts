import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { acceptInvite } from "@/lib/auth/accounts";
import { validPassword } from "@/lib/auth/password";
import { firstFactor } from "@/lib/auth/sign-in";
import { appUrl, missingSignInConfig } from "@/lib/config";
import { msg } from "@/lib/i18n";

export async function POST(request: Request) {
  if (missingSignInConfig().length > 0) return new Response(msg("Sign-in is not configured"), { status: 503 });
  const form = await request.formData();
  const token = String(form.get("token") ?? "");
  const password = form.get("password");
  const back = (path: string) => NextResponse.redirect(appUrl(path), 303);
  if (!validPassword(password)) return back(`/invite/${encodeURIComponent(token)}?error=password`);
  const user = await acceptInvite(getDb(), token, password);
  if (!user) return back(`/invite/${encodeURIComponent(token)}`);
  const response = new NextResponse(null, { status: 303 });
  // An existing account keeps its two-factor step after a new password.
  response.headers.set("Location", appUrl((await firstFactor(response, user)) ?? "/").href);
  return response;
}
