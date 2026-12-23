import { randomBytes } from "node:crypto";

import { NextResponse } from "next/server";

import { getCurrentUser } from "@/lib/auth/current-user";
import { cookieOptions } from "@/lib/auth/session";
import { forgeConfig, isOtherForge } from "@/lib/forges/config";
import { forgeClient } from "@/lib/forges/oauth";

export async function GET(_: Request, { params }: RouteContext<"/api/forges/[forge]/connect">) {
  if (!(await getCurrentUser())) return new Response("Forbidden", { status: 403 });
  const { forge } = await params;
  if (!isOtherForge(forge) || !forgeConfig(forge)) return new Response("Not found", { status: 404 });
  const state = randomBytes(32).toString("base64url");
  const response = NextResponse.redirect(forgeClient(forge).authorizeUrl(state));
  response.cookies.set(`plenum_${forge}_state`, state, cookieOptions(600));
  return response;
}
