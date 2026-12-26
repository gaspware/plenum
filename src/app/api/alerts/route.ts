import { getDb } from "@/db";
import { hasDevice, removeDevice, sendTest, subscribeDevice } from "@/lib/alerts";
import { parseSubscription } from "@/lib/alerts/subscription";
import { vapidKeys } from "@/lib/alerts/push";
import { assertReachable } from "@/lib/agents/guarded-fetch";
import { getCurrentUser } from "@/lib/auth/current-user";
import { msg } from "@/lib/i18n";

export async function GET() {
  if (!(await getCurrentUser())) return new Response("Forbidden", { status: 403 });
  return Response.json({ publicKey: vapidKeys().publicKey });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  const body = await request.json().catch(() => null);
  const db = getDb();
  if (body?.action === "test") return Response.json(await sendTest(db, user.id));
  if (body?.action === "status") {
    return Response.json({ on: await hasDevice(db, user.id, String(body.endpoint)) });
  }
  if (body?.action === "unsubscribe") {
    await removeDevice(db, user.id, { endpoint: String(body.endpoint) });
    return Response.json({ on: false });
  }
  const subscription = body?.action === "subscribe" && parseSubscription(body.subscription);
  if (!subscription) return new Response("Invalid request", { status: 400 });
  try {
    await assertReachable(new URL(subscription.endpoint));
  } catch {
    return new Response(msg("This browser's push service cannot be reached."), { status: 400 });
  }
  await subscribeDevice(db, user.id, subscription, String(body.device ?? "Browser").slice(0, 60));
  return Response.json({ on: true });
}
