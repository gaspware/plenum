import { NextResponse } from "next/server";

import { appUrl } from "@/lib/config";
import { pinProject } from "@/lib/projects/status";
import { ownProject } from "@/lib/runs/own-project";

export async function POST(request: Request, { params }: RouteContext<"/api/projects/[id]/pin">) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const form = await request.formData();
  await pinProject(own.db, own.user.id, own.project.id, form.get("pinned") === "1");
  return NextResponse.redirect(appUrl("/"), 303);
}
