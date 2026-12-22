import { NextResponse } from "next/server";

import { getOwner } from "@/lib/auth/current-user";
import { MAX_KEEP, saveSettings } from "@/lib/backups";
import { startBackup } from "@/lib/backups/jobs";
import { removeRemote, saveRemote } from "@/lib/backups/remote";
import { appUrl } from "@/lib/config";

export async function POST(request: Request) {
  if (!await getOwner()) return new Response("Forbidden", { status: 403 });
  const form = await request.formData();
  let done = "";
  if (form.get("action") === "settings") {
    const hour = Number(form.get("hour"));
    const keep = Number(form.get("keep"));
    const valid = Number.isInteger(hour) && hour >= 0 && hour < 24 && Number.isInteger(keep) && keep >= 1 && keep <= MAX_KEEP;
    if (valid) await saveSettings({ daily: form.has("daily"), hour, keep });
    done = valid ? "?saved" : "?error=settings";
  } else if (form.get("action") === "s3") {
    const field = (name: string) => String(form.get(name) ?? "").trim();
    const saved = await saveRemote({
      endpoint: field("endpoint"), region: field("region"), bucket: field("bucket"), prefix: field("prefix"),
      accessKeyId: field("accessKeyId"), secretAccessKey: field("secretAccessKey"),
    });
    done = saved ? "?s3=saved" : "?error=s3";
  } else if (form.get("action") === "s3-remove") {
    await removeRemote();
    done = "?s3=removed";
  } else if (!startBackup("manual")) done = "?error=busy";
  return NextResponse.redirect(appUrl(`/backups${done}`), 303);
}
