import { randomBytes } from "node:crypto";

import { NextResponse } from "next/server";

import { cookieOptions, hostCookie } from "@/lib/auth/session";
import { missingSignInConfig } from "@/lib/config";
import { forgeConfig, isOtherForge } from "@/lib/forges/config";
import { forgeClient } from "@/lib/forges/oauth";

export async function GET(_: Request, { params }: RouteContext<"/api/forges/[forge]/connect">) {
  const { forge } = await params;
  if (missingSignInConfig().length > 0 || !isOtherForge(forge) || !forgeConfig(forge)) return new Response("Not found", { status: 404 });
  const state = randomBytes(32).toString("base64url");
  const response = NextResponse.redirect(forgeClient(forge).authorizeUrl(state));
  response.cookies.set(hostCookie(`plenum_${forge}_state`), state, cookieOptions(600));
  return response;
}
