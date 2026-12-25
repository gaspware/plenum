import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { getAlertSettings, removeDevice, saveAlertSettings } from "@/lib/alerts";
import { emailConfigured, isEmail } from "@/lib/alerts/email";
import { getCurrentUser } from "@/lib/auth/current-user";
import { appUrl } from "@/lib/config";
import { isTime, isTimeZone } from "@/lib/schedule/time";
import { nextSummary } from "@/lib/summary";

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  const form = await request.formData();
  const back = (result: string) => NextResponse.redirect(appUrl(`/settings?alerts=${result}#alerts`), 303);
  const device = String(form.get("remove") ?? "");
  if (device) {
    if (/^[0-9a-f-]{36}$/i.test(device)) await removeDevice(getDb(), user.id, { id: device });
    return back("removed");
  }
  const email = String(form.get("email") ?? "").trim();
  if (email && !isEmail(email)) return back("email");
  // Members get mail only at their confirmed address, so the server cannot be made to mail strangers.
  // An address saved earlier is kept.
  if (email && emailConfigured() && user.role !== "owner" && !(user.emailVerifiedAt && email.toLowerCase() === user.email)) {
    if (email !== (await getAlertSettings(getDb(), user.id)).email) return back("unconfirmed");
  }
  const time = String(form.get("summaryTime") ?? "");
  const timeZone = String(form.get("timeZone") ?? "");
  const summary = isTime(time) && isTimeZone(timeZone) ? { time, timeZone } : null;
  await saveAlertSettings(getDb(), user.id, {
    finished: form.has("finished"), failed: form.has("failed"), needsYou: form.has("needsYou"),
    // Without SMTP the field is not shown, so a saved address stays.
    ...(emailConfigured() && { email: email || null }),
    summaryTime: summary?.time ?? null,
    summaryTimeZone: summary?.timeZone ?? null,
    summaryNextAt: summary && nextSummary(summary.time, summary.timeZone),
  });
  return back("saved");
}
