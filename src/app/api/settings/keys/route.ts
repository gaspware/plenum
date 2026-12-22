import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { deleteModelKey, saveModelKey } from "@/lib/agents/keys";
import { isProvider } from "@/lib/agents/models";
import { getCurrentUser } from "@/lib/auth/current-user";
import { appUrl } from "@/lib/config";

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  const form = await request.formData();
  const provider = String(form.get("provider"));
  if (!isProvider(provider)) return new Response("Unknown provider", { status: 400 });
  const key = String(form.get("key") ?? "").trim();
  let done = "";
  if (form.has("remove")) {
    await deleteModelKey(getDb(), user.id, provider);
    done = "?removed";
  } else if (key) {
    await saveModelKey(getDb(), user.id, provider, key);
    done = "?saved";
  }
  return NextResponse.redirect(appUrl(`/settings${done}`), 303);
}
