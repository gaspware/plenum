import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { approveRequest } from "@/lib/auth/access";
import { getCurrentUser } from "@/lib/auth/current-user";
import { appUrl } from "@/lib/config";

export async function POST(request: Request) {
  const user = await getCurrentUser();
  const githubId = Number((await request.formData()).get("githubId"));
  if (!user || !Number.isSafeInteger(githubId) || !(await approveRequest(getDb(), user, githubId))) {
    return new Response("Forbidden", { status: 403 });
  }
  return NextResponse.redirect(appUrl("/"), 303);
}
