import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { identities } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth/current-user";
import { signInWays } from "@/lib/auth/ways";
import { deleteUserTokens } from "@/lib/auth/tokens";
import { appUrl } from "@/lib/config";
import { isOtherForge } from "@/lib/forges/config";

export async function POST(_: Request, { params }: RouteContext<"/api/forges/[forge]/disconnect">) {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  const { forge } = await params;
  if (!isOtherForge(forge)) return new Response("Not found", { status: 404 });
  const db = getDb();
  await deleteUserTokens(db, user.id, forge);
  // The account keeps signing in when it is the only way left.
  if ((await signInWays(db, user)) > 1) {
    await db.delete(identities).where(and(eq(identities.userId, user.id), eq(identities.provider, forge)));
  }
  return NextResponse.redirect(appUrl("/settings"), 303);
}
