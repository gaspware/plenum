/** What a user's computer sends back over its connection. */
import { getDb } from "@/db";
import { allowedLogins } from "@/lib/config";
import { findRunner } from "@/lib/runners";
import { linkOf, type Frame } from "@/lib/runners/hub";
import { msg } from "@/lib/i18n";

const MAX_BYTES = 2 * 1024 * 1024;

export async function POST(request: Request) {
  const token = /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  const runner = token ? await findRunner(getDb(), token, allowedLogins()) : null;
  if (!runner) return new Response("Unknown token", { status: 401 });
  const link = linkOf(runner.id);
  if (!link || link.session !== new URL(request.url).searchParams.get("session")) {
    return new Response(msg("The connection is gone"), { status: 409 });
  }
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES) return new Response("Too large", { status: 413 });
  let frames: Frame[];
  try {
    frames = (await request.text()).split("\n").filter(Boolean).map((line) => JSON.parse(line) as Frame);
  } catch {
    return new Response("Invalid request", { status: 400 });
  }
  await link.receive(frames);
  return new Response(null, { status: 204 });
}
