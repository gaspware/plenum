import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { emailConfigured, sendReset } from "@/lib/alerts/email";
import { createReset } from "@/lib/auth/accounts";
import { normalizeEmail } from "@/lib/auth/password";
import { clientAddress, mayTry } from "@/lib/auth/rate-limit";
import { appUrl, missingSignInConfig } from "@/lib/config";

async function mail(email: string) {
  const token = await createReset(getDb(), email);
  if (token) await sendReset(email, appUrl(`/invite/${token}`).href);
}

export async function POST(request: Request) {
  if (missingSignInConfig().length > 0) return new Response("Sign-in is not configured", { status: 503 });
  const email = normalizeEmail((await request.formData()).get("email"));
  const to = (query: string) => NextResponse.redirect(appUrl(`/forgot?${query}`), 303);
  if (!email || !emailConfigured()) return to("");
  const address = clientAddress(request.headers);
  if ((address && !mayTry(`forgot-from:${address}`)) || !mayTry(`forgot:${email}`, 3)) return to("error=slow");
  // Not awaited: neither the answer nor its timing says whether the account exists.
  void mail(email).catch((error) => console.error("Password reset failed:", (error as Error).message));
  return to("sent=1");
}
