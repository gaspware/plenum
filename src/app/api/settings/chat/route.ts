import { randomBytes } from "node:crypto";

import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { listChannels, removeChannel, saveChannel } from "@/lib/chat";
import { isKind, sendMessage, setTelegramWebhook } from "@/lib/chat/services";
import { appUrl } from "@/lib/config";

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  const form = await request.formData();
  const back = (result: string) => NextResponse.redirect(appUrl(`/settings?chat=${encodeURIComponent(result)}#chat`), 303);
  const kind = String(form.get("kind"));
  if (!isKind(kind)) return back("invalid");
  if (form.has("remove")) {
    await removeChannel(getDb(), user.id, kind);
    return back("removed");
  }
  const saved = (await listChannels(getDb(), user.id)).find((c) => c.kind === kind)?.config;
  const text = (name: string) => String(form.get(name) ?? "").trim();
  const channel = text("channel");
  const config = {
    token: text("token") || saved?.token || "",
    channel,
    userId: text("userId") || (kind === "telegram" ? channel : ""),
    secret: kind === "telegram" ? saved?.secret || randomBytes(32).toString("hex") : text("secret") || saved?.secret || "",
  };
  // The token goes into a URL for Telegram.
  if (Object.values(config).some((v) => !v || v.length > 500) || !/^[\w.:-]+$/.test(config.token) || !/^@?[\w-]+$/.test(channel)) {
    return back("invalid");
  }
  const row = await saveChannel(getDb(), user.id, kind, config, form.has("includeMessage"));
  try {
    if (kind === "telegram") await setTelegramWebhook(config, appUrl(`/api/chat/${row.id}`).href);
    await sendMessage(kind, config, "Plenum will send its alerts here.");
  } catch (error) {
    return back(`Saved, but the test message failed: ${(error as Error).message}`);
  }
  return back("saved");
}
