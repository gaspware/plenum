/** Callbacks from Telegram, Slack and Discord. Each is checked with the channel's own secret. */
import { getDb } from "@/db";
import { findChannel } from "@/lib/chat";
import { handleCallback } from "@/lib/chat/callback";

export async function POST(request: Request, { params }: RouteContext<"/api/chat/[id]">) {
  const db = getDb();
  const channel = await findChannel(db, (await params).id);
  if (!channel) return new Response("Not found", { status: 404 });
  return handleCallback(db, channel, request.headers, await request.text());
}
