/** An answer typed or tapped on a push notification, sent by the service worker with the session. */
import { getDb } from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { answer, deps } from "@/lib/chat/reply";
import { translate } from "@/lib/i18n";
import { localeOf } from "@/lib/alerts";

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  const body = await request.json().catch(() => null);
  const { conversationId, planId, text } = body ?? {};
  if (typeof conversationId !== "string" || typeof text !== "string") return new Response("Invalid request", { status: 400 });
  const db = getDb();
  const message = await answer(db, { userId: user.id, kind: "notification" }, conversationId, text, deps,
    typeof planId === "string" ? planId : undefined);
  return Response.json({ message: translate(await localeOf(db, user.id), message) });
}
