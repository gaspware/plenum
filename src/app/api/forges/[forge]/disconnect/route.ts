import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { deleteUserTokens } from "@/lib/auth/tokens";
import { appUrl } from "@/lib/config";
import { isOtherForge } from "@/lib/forges/config";

export async function POST(_: Request, { params }: RouteContext<"/api/forges/[forge]/disconnect">) {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  const { forge } = await params;
  if (!isOtherForge(forge)) return new Response("Not found", { status: 404 });
  await deleteUserTokens(getDb(), user.id, forge);
  return NextResponse.redirect(appUrl("/settings"), 303);
}
