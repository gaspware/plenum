import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { appUrl } from "@/lib/config";
import { deletePrompt, listPrompts, savePrompt } from "@/lib/prompts";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  return Response.json(await listPrompts(getDb(), user.id));
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  const form = await request.formData();
  const remove = form.get("remove");
  let done = "saved";
  if (typeof remove === "string") {
    await deletePrompt(getDb(), user.id, remove);
    done = "removed";
  } else if (!await savePrompt(getDb(), user.id, String(form.get("name") ?? ""), String(form.get("text") ?? ""))) {
    done = "error";
  }
  return NextResponse.redirect(appUrl(`/settings?prompt=${done}#prompts`), 303);
}
