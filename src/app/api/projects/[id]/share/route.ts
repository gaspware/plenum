import { NextResponse } from "next/server";

import { appUrl } from "@/lib/config";
import { findConversation } from "@/lib/runs/engine";
import { ownProject } from "@/lib/runs/own-project";
import { createShare, revokeShare } from "@/lib/share";

type Context = RouteContext<"/api/projects/[id]/share">;

/** `?conversation=` makes a link. A form with `revoke` removes one. */
export async function POST(request: Request, { params }: Context) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const id = new URL(request.url).searchParams.get("conversation");
  if (!id) {
    const link = String((await request.formData()).get("revoke") ?? "");
    await revokeShare(own.db, own.project.id, link);
    return NextResponse.redirect(appUrl(`/projects/${own.project.id}/settings#sharing`), 303);
  }
  const conversation = await findConversation(own.db, own.project.id, id);
  if (!conversation) return new Response("Not found", { status: 404 });
  return Response.json({ url: appUrl(`/share/${await createShare(own.db, conversation.id)}`).toString() });
}
