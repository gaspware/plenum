import { randomBytes } from "node:crypto";

import { NextResponse } from "next/server";

import { cookieOptions, hostCookie } from "@/lib/auth/session";
import { appUrl, githubSignIn, missingSignInConfig } from "@/lib/config";
import { msg } from "@/lib/i18n";

export const dynamic = "force-dynamic";

export async function GET() {
  if (missingSignInConfig().length > 0 || !githubSignIn()) return new Response(msg("Sign-in is not configured"), { status: 503 });
  const state = randomBytes(32).toString("base64url");
  const url = new URL("https://github.com/login/oauth/authorize");
  url.searchParams.set("client_id", process.env.GITHUB_APP_CLIENT_ID!);
  url.searchParams.set("redirect_uri", appUrl("/api/auth/callback").href);
  url.searchParams.set("state", state);
  const response = NextResponse.redirect(url);
  response.cookies.set(hostCookie("plenum_oauth_state"), state, cookieOptions(600));
  return response;
}
