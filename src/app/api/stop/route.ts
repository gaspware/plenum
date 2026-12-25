import { getDb } from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { emergencyStop, resume } from "@/lib/stop";

/** The emergency stop. */
export async function POST() {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  return Response.json(await emergencyStop(getDb(), user));
}

export async function DELETE() {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  await resume(getDb(), user);
  return new Response(null, { status: 204 });
}
