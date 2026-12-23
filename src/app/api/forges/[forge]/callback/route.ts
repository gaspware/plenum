import { NextResponse, type NextRequest } from "next/server";

import { getDb } from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { saveForgeAccount } from "@/lib/auth/tokens";
import { appUrl } from "@/lib/config";
import { forgeConfig, isOtherForge } from "@/lib/forges/config";
import { forgeClient } from "@/lib/forges/oauth";

export async function GET(request: NextRequest, { params }: RouteContext<"/api/forges/[forge]/callback">) {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  const { forge } = await params;
  if (!isOtherForge(forge) || !forgeConfig(forge)) return new Response("Not found", { status: 404 });
  const cookie = `plenum_${forge}_state`;
  const finish = (result: string) => {
    const response = NextResponse.redirect(appUrl(`/settings?${result}=${forge}`));
    response.cookies.delete(cookie);
    return response;
  };

  const code = request.nextUrl.searchParams.get("code");
  const state = request.nextUrl.searchParams.get("state");
  if (!code || !state || state !== request.cookies.get(cookie)?.value) return finish("failed");
  try {
    const client = forgeClient(forge);
    const tokens = await client.exchangeCode(code, client.redirectUri);
    await saveForgeAccount(getDb(), user.id, forge, await client.getUser(tokens.accessToken), tokens);
    return finish("connected");
  } catch (error) {
    // Message only: request details could carry a token.
    console.error("Connecting the account failed:", error instanceof Error ? error.message : "unknown error");
    // Most often the account is already connected to another Plenum user.
    return finish("failed");
  }
}
