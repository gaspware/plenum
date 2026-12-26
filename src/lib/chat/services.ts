/** How each chat service is sent to and how its callbacks are trusted. */
import { createHmac, createPublicKey, timingSafeEqual, verify } from "node:crypto";
import { msg } from "@/lib/i18n";

export const KINDS = ["telegram", "slack", "discord"] as const;
export type Kind = (typeof KINDS)[number];

/**
 * `channel` is the Telegram chat or the Slack or Discord channel id. Only `userId` may answer.
 * `secret` checks callbacks: our own for Telegram, Slack's signing secret, Discord's public key.
 */
export type Config = { token: string; channel: string; userId: string; secret: string };

export const FIELDS: Record<Kind, { label: string; token: string; channel: string; userId: string; secret?: string }> = {
  telegram: { label: "Telegram", token: msg("Bot token"), channel: msg("Chat ID"), userId: msg("Your user ID (blank in a private chat)") },
  slack: { label: "Slack", token: msg("Bot token (xoxb-…)"), channel: msg("Channel ID"), userId: msg("Your member ID"), secret: msg("Signing secret") },
  discord: { label: "Discord", token: msg("Bot token"), channel: msg("Channel ID"), userId: msg("Your user ID"), secret: msg("Application public key") },
};

export const isKind = (value: unknown): value is Kind => KINDS.includes(value as Kind);

const LIMIT: Record<Kind, number> = { telegram: 4000, slack: 3500, discord: 1900 };

async function post(send: typeof fetch, url: string, body: object, headers: Record<string, string> = {}) {
  const response = await send(url, {
    method: "POST", headers: { "content-type": "application/json; charset=utf-8", ...headers },
    body: JSON.stringify(body), signal: AbortSignal.timeout(15_000),
  });
  const json = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  // Slack answers 200 with `ok: false`.
  if (!response.ok || json?.ok === false) {
    throw new Error(String(json?.description ?? json?.error ?? json?.message ?? `status ${response.status}`));
  }
  return json ?? {};
}

const slackText = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** Returns the sent message's id. With `conversationId`, the message invites an answer. */
export async function sendMessage(
  kind: Kind, { token, channel }: Config, text: string, conversationId?: string, send: typeof fetch = fetch,
): Promise<string> {
  const cut = text.length > LIMIT[kind] ? `${text.slice(0, LIMIT[kind])}…` : text;
  if (kind === "telegram") {
    const body = await post(send, `https://api.telegram.org/bot${token}/sendMessage`, {
      chat_id: channel, text: cut, link_preview_options: { is_disabled: true },
    });
    return String((body.result as { message_id?: number })?.message_id);
  }
  if (kind === "slack") {
    const body = await post(send, "https://slack.com/api/chat.postMessage",
      { channel, text: slackText(cut), unfurl_links: false }, { Authorization: `Bearer ${token}` });
    return String(body.ts);
  }
  const body = await post(send, `https://discord.com/api/v10/channels/${encodeURIComponent(channel)}/messages`, {
    content: cut, allowed_mentions: { parse: [] }, flags: 4,
    ...(conversationId && {
      components: [{ type: 1, components: [{ type: 2, style: 1, label: "Reply", custom_id: `reply:${conversationId}` }] }],
    }),
  }, { Authorization: `Bot ${token}` });
  return String(body.id);
}

export const setTelegramWebhook = ({ token, secret }: Config, url: string, send: typeof fetch = fetch) =>
  post(send, `https://api.telegram.org/bot${token}/setWebhook`, { url, secret_token: secret, allowed_updates: ["message"] });

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function trusted(kind: Kind, { secret }: Config, headers: Headers, body: string, now = Date.now()) {
  if (kind === "telegram") return same(headers.get("x-telegram-bot-api-secret-token") ?? "", secret);
  if (kind === "slack") {
    const time = headers.get("x-slack-request-timestamp") ?? "";
    // Older requests may be replays.
    if (!(Math.abs(now / 1000 - Number(time)) < 300)) return false;
    const expected = `v0=${createHmac("sha256", secret).update(`v0:${time}:${body}`).digest("hex")}`;
    return same(headers.get("x-slack-signature") ?? "", expected);
  }
  const signature = headers.get("x-signature-ed25519") ?? "";
  if (!/^[0-9a-f]{128}$/i.test(signature) || !/^[0-9a-f]{64}$/i.test(secret)) return false;
  // The fixed DER header of a raw ed25519 public key.
  const key = createPublicKey({ key: Buffer.from(`302a300506032b6570032100${secret}`, "hex"), format: "der", type: "spki" });
  const signed = Buffer.from((headers.get("x-signature-timestamp") ?? "") + body);
  return verify(null, signed, key, Buffer.from(signature, "hex"));
}
