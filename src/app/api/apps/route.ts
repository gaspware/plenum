import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { AppError, checkApp, removeApp, saveApp } from "@/lib/apps";
import { getCurrentUser } from "@/lib/auth/current-user";
import { appUrl } from "@/lib/config";
import { coolify, getConnection } from "@/lib/deploy/coolify";
import { ownProject } from "@/lib/runs/own-project";
import { msg } from "@/lib/i18n";

/** Form fields `project` and either `url` (empty to use the Coolify application's) or `remove`. */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response(msg("Not signed in"), { status: 401 });
  const form = await request.formData();
  const own = await ownProject(String(form.get("project") ?? ""));
  if (!own) return new Response("Not found", { status: 404 });
  const { db, project } = own;
  const back = (problem?: string) =>
    NextResponse.redirect(appUrl(`/apps${problem ? `?problem=${encodeURIComponent(problem)}` : ""}`), 303);
  if (form.get("remove")) {
    await removeApp(db, project.id);
    return back();
  }
  let url = String(form.get("url") ?? "").trim();
  if (!url && project.coolifyApp) {
    const connection = await getConnection(getDb(), user.id);
    url = (connection && (await coolify(connection).app(project.coolifyApp).catch(() => null))?.url) || "";
  }
  try {
    await saveApp(db, project.id, url);
  } catch (error) {
    if (error instanceof AppError) return back(error.message);
    throw error;
  }
  await checkApp(db, { projectId: project.id, url: new URL(url).toString() });
  return back();
}
