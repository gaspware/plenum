/** The connection a user's computer keeps open; see runner/runner.mjs and lib/runners/hub. */
import { getDb } from "@/db";
import { allowedLogins } from "@/lib/config";
import { findRunner } from "@/lib/runners";
import { connect, dockerHostOf, type Link } from "@/lib/runners/hub";
import { VERSION } from "@/lib/updates";
import { Sandboxes } from "@/sandbox";
import { sandboxConfig } from "@/sandbox/config";
import { Docker } from "@/sandbox/docker";

export const dynamic = "force-dynamic";

/** Nothing runs on the computer until a sandbox there has been seen to be kept off its network. */
async function verify(runnerId: string, link: Link) {
  link.problem = "The computer is getting ready.";
  try {
    const answer = await new Sandboxes().checkFirewall(new Docker(await dockerHostOf(runnerId)));
    link.problem = answer === "blocked" ? undefined : "Its sandboxes can reach the computer itself, so it is not used.";
  } catch (error) {
    console.error("Runner check failed:", (error as Error).message);
    link.problem = "The computer could not start a sandbox. Its log says why.";
  }
}

export async function GET(request: Request) {
  const token = /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  const runner = token ? await findRunner(getDb(), token, allowedLogins()) : null;
  if (!runner) return new Response("Unknown token", { status: 401 });
  const { link, body } = connect(runner.id, { image: sandboxConfig().image, version: VERSION },
    new URL(request.url).searchParams.get("docker") === "1");
  request.signal.addEventListener("abort", () => link.close(), { once: true });
  void verify(runner.id, link);
  return new Response(body, {
    headers: { "content-type": "application/x-ndjson", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" },
  });
}
