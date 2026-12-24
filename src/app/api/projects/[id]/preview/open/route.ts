import { cookies } from "next/headers";

import { SESSION_COOKIE } from "@/lib/auth/session";
import { previewConfig } from "@/lib/preview/config";
import { createTicket, safePath } from "@/lib/preview/ticket";
import { ownCheckout } from "@/lib/runs/own-project";

/** Sends the browser to the preview origin with a ticket for this project. */
export async function GET(request: Request, { params }: RouteContext<"/api/projects/[id]/preview/open">) {
  const own = await ownCheckout((await params).id, request, "editor");
  const session = (await cookies()).get(SESSION_COOKIE)?.value;
  const config = previewConfig();
  if (!own || !session || "problem" in config) return new Response("Not found", { status: 404 });
  const path = safePath(new URL(request.url).searchParams.get("path"));
  const target = new URL("/__plenum/open", config.origin);
  target.searchParams.set("ticket", createTicket({ session, projectId: own.project.id, workspace: own.project.workspace }, path));
  return new Response(null, { status: 303, headers: { location: target.href, "cache-control": "no-store" } });
}
