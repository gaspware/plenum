import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { users } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth/current-user";
import { appUrl } from "@/lib/config";
import { isLocale } from "@/lib/i18n";

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  const locale = (await request.formData()).get("locale");
  // Anything else goes back to following the browser.
  await getDb().update(users).set({ locale: isLocale(locale) ? locale : null }).where(eq(users.id, user.id));
  return NextResponse.redirect(appUrl("/settings#account"), 303);
}
