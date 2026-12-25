import { getDb } from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { createRunner, listRunners, revokeRunner, setAllowMembers } from "@/lib/runners";
import { msg } from "@/lib/i18n";

const forbidden = () => new Response("Forbidden", { status: 403 });
const UUID = /^[0-9a-f-]{36}$/i;

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return forbidden();
  return Response.json({ computers: await listRunners(getDb(), user.id) });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return forbidden();
  const name = String((await request.json().catch(() => null))?.name ?? "").trim().slice(0, 80);
  if (!name) return new Response(msg("Enter a name."), { status: 400 });
  const db = getDb();
  const token = await createRunner(db, user.id, name);
  if (!token) return new Response(msg("Remove a computer first."), { status: 409 });
  return Response.json({ token, computers: await listRunners(db, user.id) });
}

export async function PATCH(request: Request) {
  const user = await getCurrentUser();
  if (!user) return forbidden();
  const body = await request.json().catch(() => null);
  if (!UUID.test(body?.id) || typeof body.allowMembers !== "boolean") return new Response("Invalid request", { status: 400 });
  const db = getDb();
  await setAllowMembers(db, user.id, body.id, body.allowMembers);
  return Response.json({ computers: await listRunners(db, user.id) });
}

export async function DELETE(request: Request) {
  const user = await getCurrentUser();
  if (!user) return forbidden();
  const db = getDb();
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (UUID.test(id)) await revokeRunner(db, user.id, id);
  return Response.json({ computers: await listRunners(db, user.id) });
}
