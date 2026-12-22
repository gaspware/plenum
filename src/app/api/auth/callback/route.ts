import { NextResponse, type NextRequest } from "next/server";

import { getDb } from "@/db";
import { admit } from "@/lib/auth/access";
import { cookieOptions, createSession, SESSION_COOKIE } from "@/lib/auth/session";
import { saveUserTokens } from "@/lib/auth/tokens";
import { allowedLogins, appUrl, missingSignInConfig } from "@/lib/config";
import { github, GitHubAuthError } from "@/lib/github";

export async function GET(request: NextRequest) {
  if (missingSignInConfig().length > 0) return new Response("Sign-in is not configured", { status: 503 });
  const finish = (path: string) => {
    const response = NextResponse.redirect(appUrl(path));
    response.cookies.delete("plenum_oauth_state");
    return response;
  };

  const code = request.nextUrl.searchParams.get("code");
  const state = request.nextUrl.searchParams.get("state");
  if (!code || !state || state !== request.cookies.get("plenum_oauth_state")?.value) {
    return finish("/?error=failed");
  }

  try {
    const tokens = await github.exchangeCode(code, appUrl("/api/auth/callback").href);
    const db = getDb();
    const user = await admit(db, await github.getUser(tokens.accessToken), allowedLogins());
    if (!user) return finish("/?error=refused");
    await saveUserTokens(db, user.id, tokens);
    const response = finish("/");
    response.cookies.set(SESSION_COOKIE, await createSession(db, user.id), cookieOptions());
    return response;
  } catch (error) {
    // Message only: request details could carry a token.
    console.error("GitHub sign-in failed:", error instanceof Error ? error.message : "unknown error");
    return finish(error instanceof GitHubAuthError ? "/?error=app" : "/?error=failed");
  }
}
