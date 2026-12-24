import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { appUrl } from "@/lib/config";
import { deleteSkill, saveSkill } from "@/lib/skills";

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  const form = await request.formData();
  const remove = form.get("remove");
  let done = "saved";
  if (typeof remove === "string") {
    await deleteSkill(getDb(), user.id, remove);
    done = "removed";
  } else if (!await saveSkill(getDb(), user.id, String(form.get("content") ?? "").replaceAll("\r\n", "\n"))) {
    done = "error";
  }
  return NextResponse.redirect(appUrl(`/settings?skill=${done}#skills`), 303);
}
