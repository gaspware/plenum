import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { saveSoundKey } from "@/lib/agents/keys";
import { getCurrentUser } from "@/lib/auth/current-user";
import { appUrl } from "@/lib/config";

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  const form = await request.formData();
  const key = String(form.get("key") ?? "").trim();
  let done = "";
  if (form.has("remove")) {
    await saveSoundKey(getDb(), user.id, null);
    done = "?removed";
  } else if (key) {
    await saveSoundKey(getDb(), user.id, key);
    done = "?saved";
  }
  return NextResponse.redirect(appUrl(`/settings${done}`), 303);
}
