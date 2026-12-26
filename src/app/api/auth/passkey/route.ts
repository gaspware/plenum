import { NextResponse, type NextRequest } from "next/server";

import { getDb } from "@/db";
import { hasAccess } from "@/lib/auth/access";
import {
  authenticate, authenticationOptions, CHALLENGE_COOKIE, CHALLENGE_SECONDS, openChallenge, sealChallenge,
} from "@/lib/auth/passkeys";
import { cookieOptions } from "@/lib/auth/session";
import { startSession } from "@/lib/auth/sign-in";
import { allowedLogins, missingSignInConfig } from "@/lib/config";
import { msg } from "@/lib/i18n";

/** The challenge to sign. */
export async function GET() {
  if (missingSignInConfig().length > 0) return new Response(msg("Sign-in is not configured"), { status: 503 });
  const options = await authenticationOptions();
  const response = NextResponse.json(options);
  response.cookies.set(CHALLENGE_COOKIE, sealChallenge(options.challenge, "sign-in"), cookieOptions(CHALLENGE_SECONDS));
  return response;
}

/** Signs in. A passkey verifies the person on their device, so no second step follows. */
export async function POST(request: NextRequest) {
  const challenge = openChallenge(request.cookies.get(CHALLENGE_COOKIE)?.value, "sign-in");
  if (!challenge || missingSignInConfig().length > 0) return new Response("Try again.", { status: 400 });
  const db = getDb();
  const user = await authenticate(db, await request.json(), challenge).catch(() => null);
  if (!user || !(await hasAccess(db, user, allowedLogins()))) {
    return new Response(msg("That passkey cannot sign in here."), { status: 403 });
  }
  const response = new NextResponse(null, { status: 204 });
  await startSession(response, user);
  response.cookies.set(CHALLENGE_COOKIE, "", cookieOptions(0));
  return response;
}
