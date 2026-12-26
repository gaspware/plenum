/** Web Push. The server's VAPID key comes from APP_ENCRYPTION_KEY, so there is nothing to set up. */
import { createECDH, hkdfSync } from "node:crypto";

import { generateRequestDetails } from "web-push";

import { guardedFetch } from "@/lib/agents/guarded-fetch";
import { msg } from "@/lib/i18n";

export type Target = { endpoint: string; p256dh: string; auth: string };
export type Payload = {
  title: string; body: string; url: string; tag: string;
  /** Buttons on the notification. A "text" one takes a typed answer where the browser can, as Chrome on Android. */
  actions?: { action: "approve" | "reply"; title: string; type?: "text"; placeholder?: string }[];
  /** What those buttons answer. */
  reply?: { conversationId: string; planId?: string };
};

export function vapidKeys(secret = process.env.APP_ENCRYPTION_KEY) {
  if (!secret || secret.length < 32) throw new Error(msg("APP_ENCRYPTION_KEY must be at least 32 characters"));
  const privateKey = Buffer.from(hkdfSync("sha256", secret, "", "plenum:vapid", 32));
  const curve = createECDH("prime256v1");
  curve.setPrivateKey(privateKey);
  return { publicKey: curve.getPublicKey().toString("base64url"), privateKey: privateKey.toString("base64url") };
}

/** Push services require a way to reach the sender: an https URL or a mailto address. */
function subject() {
  const url = process.env.APP_URL ?? "";
  return url.startsWith("https://") && !url.includes("localhost") ? url : "mailto:admin@example.com";
}

/** "gone" means the browser dropped the subscription for good. */
export async function sendPush(
  { endpoint, p256dh, auth }: Target, payload: Payload, send: typeof fetch = guardedFetch,
): Promise<"sent" | "gone" | "failed"> {
  try {
    const request = generateRequestDetails({ endpoint, keys: { p256dh, auth } }, JSON.stringify(payload), {
      vapidDetails: { subject: subject(), ...vapidKeys() }, TTL: 24 * 60 * 60, urgency: "high",
    });
    const headers = Object.fromEntries(
      Object.entries(request.headers).filter(([name]) => name !== "Content-Length").map(([k, v]) => [k, String(v)]),
    );
    const response = await send(request.endpoint, {
      method: "POST", headers, body: new Uint8Array(request.body!), signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 404 || response.status === 410) return "gone";
    if (!response.ok) console.error(`Push service answered ${response.status}`);
    return response.ok ? "sent" : "failed";
  } catch (error) {
    console.error("Could not send a push alert:", (error as Error).message);
    return "failed";
  }
}
