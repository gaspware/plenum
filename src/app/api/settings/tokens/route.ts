import { getDb } from "@/db";
import { createApiToken, deleteApiToken, listApiTokens } from "@/lib/api-tokens";
import { getCurrentUser } from "@/lib/auth/current-user";
import { msg } from "@/lib/i18n";

const forbidden = () => new Response("Forbidden", { status: 403 });

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return forbidden();
  const name = String((await request.json().catch(() => null))?.name ?? "").trim().slice(0, 80);
  if (!name) return new Response(msg("Enter a name."), { status: 400 });
  const db = getDb();
  const token = await createApiToken(db, user.id, name);
  if (!token) return new Response(msg("Delete a token first."), { status: 409 });
  return Response.json({ token, tokens: await listApiTokens(db, user.id) });
}

export async function DELETE(request: Request) {
  const user = await getCurrentUser();
  if (!user) return forbidden();
  const db = getDb();
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (/^[0-9a-f-]{36}$/i.test(id)) await deleteApiToken(db, user.id, id);
  return Response.json({ tokens: await listApiTokens(db, user.id) });
}
