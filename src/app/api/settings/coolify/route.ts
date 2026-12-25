import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { appUrl } from "@/lib/config";
import { coolify, getConnection, removeConnection, saveConnection } from "@/lib/deploy/coolify";

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  const form = await request.formData();
  const back = (result: string) =>
    NextResponse.redirect(appUrl(`/settings?coolify=${encodeURIComponent(result)}#coolify`), 303);
  if (form.has("remove")) {
    await removeConnection(getDb(), user.id);
    return back("removed");
  }
  const url = String(form.get("url") ?? "").trim().replace(/\/+$/, "");
  const saved = await getConnection(getDb(), user.id);
  // A blank token keeps the saved one, but never sends it to a new address.
  const token = String(form.get("token") ?? "").trim() || (saved?.url === url ? saved.token : "");
  if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol) || !token) return back("invalid");
  try {
    await coolify({ url, token }).apps();
  } catch (error) {
    return back((error as Error).message);
  }
  await saveConnection(getDb(), user.id, { url, token });
  return back("saved");
}
