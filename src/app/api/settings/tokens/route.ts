import { getDb } from "@/db";
import { createApiToken, deleteApiToken, listApiTokens } from "@/lib/api-tokens";
import { recordAudit } from "@/lib/audit";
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
  await recordAudit(db, { userId: user.id }, "token", `Created API token “${name}”`, user.login);
  return Response.json({ token, tokens: await listApiTokens(db, user.id) });
}

export async function DELETE(request: Request) {
  const user = await getCurrentUser();
  if (!user) return forbidden();
  const db = getDb();
  const id = new URL(request.url).searchParams.get("id") ?? "";
  const found = (await listApiTokens(db, user.id)).find((t) => t.id === id);
  if (found) {
    await deleteApiToken(db, user.id, id);
    await recordAudit(db, { userId: user.id }, "token", `Deleted API token “${found.name}”`, user.login);
  }
  return Response.json({ tokens: await listApiTokens(db, user.id) });
}
