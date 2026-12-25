/** The owner's settings for one member. */
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { users } from "@/db/schema";
import { saveMemberLimits } from "@/lib/agents/budget";
import { getOwner } from "@/lib/auth/current-user";
import { vouchForEmail } from "@/lib/auth/email-verify";
import { appUrl } from "@/lib/config";
import { parseMemberLimits } from "@/lib/members";

export async function POST(request: Request) {
  if (!(await getOwner())) return new Response("Forbidden", { status: 403 });
  const form = await request.formData();
  const userId = String(form.get("userId") ?? "");
  const db = getDb();
  const [member] = /^[0-9a-f-]{36}$/i.test(userId)
    ? await db.select().from(users).where(and(eq(users.id, userId), eq(users.role, "member"))) : [];
  if (!member) return new Response("Not found", { status: 404 });
  const back = (result: string) => NextResponse.redirect(appUrl(`/server?member=${result}#members`), 303);
  if (form.get("action") === "confirm-email") {
    // Only the address the owner saw, in case it changed since the page was loaded.
    if (form.get("email") !== member.email) return back("changed");
    await vouchForEmail(db, member.id);
    return back("saved");
  }
  const limits = parseMemberLimits(form);
  if (!limits) return back("invalid");
  await saveMemberLimits(db, member.id, limits);
  return back("saved");
}
