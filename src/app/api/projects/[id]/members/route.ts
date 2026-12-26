import { NextResponse } from "next/server";

import { appUrl } from "@/lib/config";
import { removeMember, setMember } from "@/lib/projects/sharing";
import { ownProject } from "@/lib/runs/own-project";
import { msg } from "@/lib/i18n";

/** Form fields `userId` and either `role` or `remove`. */
export async function POST(request: Request, { params }: RouteContext<"/api/projects/[id]/members">) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const form = await request.formData();
  const userId = String(form.get("userId") ?? "");
  const role = String(form.get("role") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(userId)) return new Response("Invalid request", { status: 400 });
  if (form.get("remove")) await removeMember(own.db, own.project.id, userId);
  else if (role !== "viewer" && role !== "editor") return new Response("Invalid role", { status: 400 });
  else if (!(await setMember(own.db, own.project, userId, role))) return new Response(msg("No such person"), { status: 400 });
  return NextResponse.redirect(appUrl(`/projects/${own.project.id}/settings#sharing`), 303);
}
