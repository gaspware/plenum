import { getDb } from "@/db";
import { mayReach, readCredentials } from "@/lib/network/policy";

/** The egress proxy asks here. The credentials are the ones a container was given; see lib/network/policy. */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const from = typeof body?.user === "string" && typeof body.password === "string" ? readCredentials(body.user, body.password) : null;
  if (!from) return new Response("Forbidden", { status: 403 });
  if (typeof body.host !== "string" || !/^[a-z0-9.:-]{1,253}$/.test(body.host)) return new Response("Invalid request", { status: 400 });
  return Response.json({ allowed: await mayReach(getDb(), from, body.host) });
}
