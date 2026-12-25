import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { AccountRuleError, deleteShared, saveInstructions, saveShared } from "@/lib/account-rules";
import { getCurrentUser } from "@/lib/auth/current-user";
import { appUrl } from "@/lib/config";

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  const form = await request.formData();
  const text = (name: string) => String(form.get(name) ?? "");
  const db = getDb();
  const remove = form.get("remove");
  let done = "saved";
  try {
    if (typeof remove === "string") await deleteShared(db, user.id, remove);
    else if (form.has("instructions")) await saveInstructions(db, user.id, text("instructions"));
    else await saveShared(db, user.id, { name: text("name").trim(), value: text("value"), secret: form.has("secret") });
  } catch (error) {
    if (!(error instanceof AccountRuleError)) throw error;
    done = error.message;
  }
  return NextResponse.redirect(appUrl(`/settings?rules=${encodeURIComponent(done)}#rules`), 303);
}
