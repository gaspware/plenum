import { getDb } from "@/db";
import { checkKeys } from "@/lib/agents/check";
import { getCurrentUser } from "@/lib/auth/current-user";
import { mayTry } from "@/lib/auth/rate-limit";
import { msg } from "@/lib/i18n";
import { checkAgents } from "@/sandbox/check";

/** Tests the user's keys and terminal agents. Each run makes one tiny model call per key. */
export async function POST() {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  if (!mayTry(`check:${user.id}`, 5)) return new Response(msg("Too many tries. Wait a few minutes."), { status: 429 });
  const [keys, agents] = await Promise.all([checkKeys(getDb(), user.id), checkAgents(user.id)]);
  return Response.json({ keys, agents });
}
