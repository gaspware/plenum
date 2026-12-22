import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { saveAccountLimits } from "@/lib/agents/budget";
import { getCurrentUser } from "@/lib/auth/current-user";
import { appUrl } from "@/lib/config";
import { parseCaps } from "@/lib/usage/caps-form";

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  const caps = parseCaps(await request.formData());
  if (caps) await saveAccountLimits(getDb(), user.id, caps);
  return NextResponse.redirect(appUrl(`/usage?${caps ? "saved" : "error"}`), 303);
}
