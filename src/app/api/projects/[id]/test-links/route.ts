import { recordAudit } from "@/lib/audit";
import { previewConfig } from "@/lib/preview/config";
import { previewStatus } from "@/lib/preview/process";
import { createTestLink, listTestLinks, revokeTestLink, TestLinkError } from "@/lib/preview/test-links";
import { ownCheckout, ownProject } from "@/lib/runs/own-project";
import { Sandboxes } from "@/sandbox";
import { msg } from "@/lib/i18n";

type Context = RouteContext<"/api/projects/[id]/test-links">;

/** Owner only, as are the other methods: a link lets anyone with the password run unreviewed code. */
export async function GET(_request: Request, { params }: Context) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  return Response.json({ links: await listTestLinks(own.db, own.project.id) });
}

/** `{ password, hours }`; `?conversation=` picks the checkout whose app the link shows. */
export async function POST(request: Request, { params }: Context) {
  const own = await ownCheckout((await params).id, request);
  if (!own) return new Response("Not found", { status: 404 });
  const config = previewConfig();
  if ("problem" in config) return new Response(config.problem, { status: 409 });
  const body = await request.json().catch(() => null);
  const port = own.project.previewPort;
  const running = port && (await previewStatus(new Sandboxes(), own.project.workspace, port)).state === "running";
  if (!running) return new Response(msg("Start the preview first."), { status: 409 });
  try {
    const token = await createTestLink(own.db, own.project, String(body?.password ?? ""), Number(body?.hours ?? 24));
    await recordAudit(own.db, own.project, "test_link", Number(body?.hours ?? 24) === 1 ? "1 hour" : `${Number(body?.hours ?? 24)} hours`);
    return Response.json({ url: `${config.origin}/__plenum/test/${token}` });
  } catch (error) {
    if (error instanceof TestLinkError) return new Response(error.message, { status: 400 });
    throw error;
  }
}

export async function DELETE(request: Request, { params }: Context) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  await revokeTestLink(own.db, own.project.id, new URL(request.url).searchParams.get("link") ?? "");
  return new Response(null, { status: 204 });
}
