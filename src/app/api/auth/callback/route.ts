import { and, eq, ne } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";

import { getDb } from "@/db";
import { users } from "@/db/schema";
import { admit } from "@/lib/auth/access";
import { getCurrentUser } from "@/lib/auth/current-user";
import { cookieOptions, hostCookie } from "@/lib/auth/session";
import { firstFactor } from "@/lib/auth/sign-in";
import { saveUserTokens } from "@/lib/auth/tokens";
import { allowedLogins, appUrl, githubSignIn, missingSignInConfig } from "@/lib/config";
import { github, GitHubAuthError } from "@/lib/github";
import { msg } from "@/lib/i18n";

export async function GET(request: NextRequest) {
  if (missingSignInConfig().length > 0 || !githubSignIn()) return new Response(msg("Sign-in is not configured"), { status: 503 });
  const stateCookie = hostCookie("plenum_oauth_state");
  const redirect = (response: NextResponse, path: string) => {
    response.headers.set("Location", appUrl(path).href);
    // Expired, not deleted: a browser ignores a `__Host-` cookie sent without Secure.
    response.cookies.set(stateCookie, "", cookieOptions(0));
    return response;
  };
  const finish = (path: string) => redirect(new NextResponse(null, { status: 307 }), path);

  const code = request.nextUrl.searchParams.get("code");
  const state = request.nextUrl.searchParams.get("state");
  if (!code || !state || state !== request.cookies.get(stateCookie)?.value) {
    return finish("/?error=failed");
  }

  try {
    const tokens = await github.exchangeCode(code, appUrl("/api/auth/callback").href);
    const db = getDb();
    const githubUser = await github.getUser(tokens.accessToken);
    const current = await getCurrentUser();
    if (current) {
      // Connects GitHub to the signed-in account. One already connected to another account is refused.
      const [taken] = await db.select().from(users).where(and(eq(users.githubId, githubUser.id), ne(users.id, current.id)));
      if (taken || (current.githubId !== null && current.githubId !== githubUser.id)) {
        return finish("/settings/security?error=github");
      }
      await db.update(users).set({ githubId: githubUser.id, login: githubUser.login }).where(eq(users.id, current.id));
      await saveUserTokens(db, current.id, tokens);
      return finish("/");
    }
    const user = await admit(db, githubUser, allowedLogins());
    if (!user) return finish("/?error=refused");
    await saveUserTokens(db, user.id, tokens);
    const response = new NextResponse(null, { status: 307 });
    const next = await firstFactor(response, user);
    return next ? redirect(response, next) : finish("/?error=refused");
  } catch (error) {
    // Message only: request details could carry a token.
    console.error("GitHub sign-in failed:", error instanceof Error ? error.message : "unknown error");
    return finish(error instanceof GitHubAuthError ? "/?error=app" : "/?error=failed");
  }
}
