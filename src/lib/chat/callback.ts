import type { Db } from "@/db";

import type { Channel } from ".";
import { answer, conversationOf, deps, firstDelivery } from "./reply";
import { sendMessage, trusted } from "./services";

/* eslint-disable @typescript-eslint/no-explicit-any -- the services' payloads, checked field by field */

const ok = () => new Response("OK");

export async function handleCallback(
  db: Db, channel: Channel, headers: Headers, raw: string, run = deps, send = sendMessage,
): Promise<Response> {
  const { kind, config, id } = channel;
  if (!trusted(kind, config, headers, raw)) return new Response("Bad signature", { status: 401 });
  let body: any;
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response("Invalid body", { status: 400 });
  }
  const tell = (text: string) => void send(kind, config, text).catch((e: Error) => console.error("Could not answer:", e.message));

  if (kind === "discord") {
    if (body.type === 1) return Response.json({ type: 1 });
    const user = String(body.member?.user?.id ?? body.user?.id);
    const say = (content: string) => Response.json({ type: 4, data: { content, flags: 64 } });
    if (user !== config.userId || body.channel_id !== config.channel) return say("Only the person who set up this alert can answer.");
    const conversationId = String(body.data?.custom_id ?? "").replace(/^reply:/, "");
    if (body.type === 3) {
      return Response.json({
        type: 9,
        data: {
          custom_id: `reply:${conversationId}`, title: "Reply to the agent",
          components: [{ type: 1, components: [{ type: 4, custom_id: "text", style: 2, label: "Message", max_length: 4000 }] }],
        },
      });
    }
    if (body.type !== 5 || !(await firstDelivery(db, `discord:${body.id}`))) return ok();
    return say(await answer(db, channel, conversationId, String(body.data?.components?.[0]?.components?.[0]?.value ?? ""), run));
  }

  let user: string, chat: string, parent: string, text: string, delivery: string;
  if (kind === "slack") {
    if (body.type === "url_verification") return Response.json({ challenge: String(body.challenge) });
    const event = body.event ?? {};
    // Edits, joins and the bot's own messages are not answers.
    if (event.type !== "message" || event.subtype || event.bot_id || !event.thread_ts) return ok();
    [user, chat, parent, delivery] = [String(event.user), String(event.channel), String(event.thread_ts), `slack:${body.event_id}`];
    text = String(event.text ?? "").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
  } else {
    const message = body.message ?? {};
    if (!message.reply_to_message || typeof message.text !== "string") return ok();
    [user, chat] = [String(message.from?.id), String(message.chat?.id)];
    [parent, text, delivery] = [String(message.reply_to_message.message_id), message.text, `telegram:${id}:${body.update_id}`];
  }
  if (user !== config.userId || chat !== config.channel) return ok();
  const conversationId = await conversationOf(db, id, parent);
  if (!conversationId || !(await firstDelivery(db, delivery))) return ok();
  // Both services retry a slow answer, so the work is not awaited.
  void answer(db, channel, conversationId, text, run).then(tell);
  return ok();
}
