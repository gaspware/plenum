import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { approveRequest, revokeAccess, revokeInvited } from "@/lib/auth/access";
import { getCurrentUser } from "@/lib/auth/current-user";
import { appUrl } from "@/lib/config";

export async function POST(request: Request) {
  const user = await getCurrentUser();
  const form = await request.formData();
  const userId = form.get("userId");
  const externalId = Number(form.get("externalId"));
  const provider = String(form.get("provider") ?? "github");
  const revoke = form.get("action") === "revoke";
  const forbidden = new Response("Forbidden", { status: 403 });
  if (!user) return forbidden;
  if (typeof userId === "string") {
    if (!/^[0-9a-f-]{36}$/.test(userId) || !(await revokeInvited(getDb(), user, userId))) return forbidden;
    return NextResponse.redirect(appUrl("/server"), 303);
  }
  const change = revoke ? revokeAccess : approveRequest;
  if (!Number.isSafeInteger(externalId) || !(await change(getDb(), user, externalId, provider))) return forbidden;
  return NextResponse.redirect(appUrl(revoke ? "/server" : "/"), 303);
}
