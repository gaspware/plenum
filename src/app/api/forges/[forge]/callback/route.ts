import { and, eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";

import { getDb } from "@/db";
import { identities } from "@/db/schema";
import { admitAccount } from "@/lib/auth/access";
import { getCurrentUser } from "@/lib/auth/current-user";
import { cookieOptions, hostCookie } from "@/lib/auth/session";
import { firstFactor } from "@/lib/auth/sign-in";
import { saveForgeAccount } from "@/lib/auth/tokens";
import { allowedLogins, appUrl, missingSignInConfig } from "@/lib/config";
import { forgeConfig, isOtherForge } from "@/lib/forges/config";
import { forgeClient } from "@/lib/forges/oauth";

export async function GET(request: NextRequest, { params }: RouteContext<"/api/forges/[forge]/callback">) {
  const { forge } = await params;
  if (missingSignInConfig().length > 0 || !isOtherForge(forge) || !forgeConfig(forge)) {
    return new Response("Not found", { status: 404 });
  }
  const user = await getCurrentUser();
  const cookie = hostCookie(`plenum_${forge}_state`);
  const redirect = (response: NextResponse, path: string) => {
    response.headers.set("Location", appUrl(path).href);
    // Expired, not deleted: a browser ignores a `__Host-` cookie sent without Secure.
    response.cookies.set(cookie, "", cookieOptions(0));
    return response;
  };
  const finish = (path: string) => redirect(new NextResponse(null, { status: 307 }), path);
  const failed = user ? `/settings?failed=${forge}` : "/?error=failed";

  const code = request.nextUrl.searchParams.get("code");
  const state = request.nextUrl.searchParams.get("state");
  if (!code || !state || state !== request.cookies.get(cookie)?.value) return finish(failed);
  try {
    const db = getDb();
    const client = forgeClient(forge);
    const tokens = await client.exchangeCode(code, client.redirectUri);
    const who = await client.getUser(tokens.accessToken);
    if (user) {
      // One Plenum user per account.
      const [identity] = await db.select().from(identities)
        .where(and(eq(identities.provider, forge), eq(identities.externalId, who.id)));
      if (identity && identity.userId !== user.id) return finish(failed);
      await saveForgeAccount(db, user.id, forge, who, tokens);
      await db.insert(identities).values({ provider: forge, externalId: who.id, userId: user.id, login: who.login })
        .onConflictDoUpdate({ target: [identities.userId, identities.provider], set: { externalId: who.id, login: who.login } });
      return finish(`/settings?connected=${forge}`);
    }
    const signedIn = await admitAccount(db, { provider: forge, externalId: who.id, login: who.login }, allowedLogins());
    if (!signedIn) return finish("/?error=refused");
    await saveForgeAccount(db, signedIn.id, forge, who, tokens);
    const response = new NextResponse(null, { status: 307 });
    const next = await firstFactor(response, signedIn);
    return next ? redirect(response, next) : finish("/?error=refused");
  } catch (error) {
    // Message only: request details could carry a token.
    console.error("Forge sign-in failed:", error instanceof Error ? error.message : "unknown error");
    return finish(failed);
  }
}
