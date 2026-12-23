import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { approveRequest, revokeAccess } from "@/lib/auth/access";
import { getCurrentUser } from "@/lib/auth/current-user";
import { appUrl } from "@/lib/config";

export async function POST(request: Request) {
  const user = await getCurrentUser();
  const form = await request.formData();
  const githubId = Number(form.get("githubId"));
  const revoke = form.get("action") === "revoke";
  const change = revoke ? revokeAccess : approveRequest;
  if (!user || !Number.isSafeInteger(githubId) || !(await change(getDb(), user, githubId))) {
    return new Response("Forbidden", { status: 403 });
  }
  return NextResponse.redirect(appUrl(revoke ? "/server" : "/"), 303);
}
