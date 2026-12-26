import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { projects } from "@/db/schema";
import { saveLimits } from "@/lib/agents/budget";
import { findOwnProject } from "@/lib/agents/project";
import { parsePhpVersions, parseSettings } from "@/lib/agents/settings-form";
import { saveAgentSlot } from "@/lib/agents/slots";
import { getCurrentUser } from "@/lib/auth/current-user";
import { appUrl } from "@/lib/config";
import { dropSpare } from "@/lib/workspaces/spare";

export async function POST(request: Request, { params }: RouteContext<"/api/projects/[id]/settings">) {
  const user = await getCurrentUser();
  const db = getDb();
  const project = user && (await findOwnProject(db, (await params).id, user.id));
  if (!project) return new Response("Not found", { status: 404 });
  const form = await request.formData();
  if (project.kind === "terminal") {
    const testCommand = String(form.get("testCommand") ?? "").trim().slice(0, 1000) || null;
    await db.update(projects).set({ testCommand, phpVersions: parsePhpVersions(form) }).where(eq(projects.id, project.id));
    return NextResponse.redirect(appUrl(`/projects/${project.id}/settings?saved`), 303);
  }
  const settings = parseSettings(form);
  if (!settings) return new Response("Invalid settings", { status: 400 });
  for (const slot of settings.slots) await saveAgentSlot(db, project.id, slot);
  await saveLimits(db, project.id, settings.limits);
  const { testCommand, phpVersions, instructions, autoRepair, autopilot, backupModels, autoModels, cheapModels } = settings;
  const fasterStarts = form.get("fasterStarts") === "on";
  await db.update(projects).set({ fasterStarts, testCommand, phpVersions, instructions, autoRepair, autopilot, backupModels, autoModels, cheapModels }).where(eq(projects.id, project.id));
  // Made within a minute when turned on; removed now when turned off.
  if (!fasterStarts) void dropSpare(db, project.id).catch((e: Error) => console.error("Could not remove a prepared checkout:", e.message));
  return NextResponse.redirect(appUrl(`/projects/${project.id}/settings?saved`), 303);
}
