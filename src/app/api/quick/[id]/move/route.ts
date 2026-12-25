import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { appUrl } from "@/lib/config";
import { deleteChat, moveChat, QuickChatError } from "@/lib/quick-chat";

/** Moves the chat into a project, or with `delete`, removes it. */
export async function POST(request: Request, { params }: RouteContext<"/api/quick/[id]/move">) {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  const { id } = await params;
  const form = await request.formData();
  if (form.has("delete")) {
    await deleteChat(getDb(), user.id, id);
    return NextResponse.redirect(appUrl("/chat"), 303);
  }
  const projectId = String(form.get("projectId") ?? "");
  try {
    const conversation = await moveChat(getDb(), user.id, id, projectId);
    return NextResponse.redirect(appUrl(`/projects/${projectId}?conversation=${conversation}`), 303);
  } catch (error) {
    if (!(error instanceof QuickChatError)) throw error;
    return new Response(error.message, { status: 400 });
  }
}
