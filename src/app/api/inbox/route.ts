import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { appUrl } from "@/lib/config";
import { dismiss } from "@/lib/inbox";

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  await dismiss(getDb(), user.id, (await request.formData()).getAll("key").map(String));
  return NextResponse.redirect(appUrl("/inbox"), 303);
}
