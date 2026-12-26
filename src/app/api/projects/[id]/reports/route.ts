import { NextResponse } from "next/server";

import { appUrl } from "@/lib/config";
import { createKey, dismissReport, findReport, ReportError, revokeKey } from "@/lib/reports";
import { startFix } from "@/lib/reports/fix";
import { RunActiveError, TerminalProjectError } from "@/lib/runs/engine";
import { ownProject } from "@/lib/runs/own-project";
import { msg } from "@/lib/i18n";

export async function POST(request: Request, { params }: RouteContext<"/api/projects/[id]/reports">) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const { db, project } = own;
  const form = await request.formData();
  const text = (name: string) => String(form.get(name) ?? "");
  const page = `/projects/${project.id}/reports`;
  try {
    if (text("action") === "create") await createKey(db, project.id, text("name"), form.has("autoFix"));
    if (text("action") === "revoke") await revokeKey(db, project.id, text("id"));
    if (text("action") === "dismiss") await dismissReport(db, project.id, text("id"));
    if (text("action") === "fix") {
      const report = await findReport(db, project.id, text("id"));
      if (!report) throw new ReportError(msg("That report is gone."));
      const { conversationId } = await startFix(report);
      return NextResponse.redirect(appUrl(`/projects/${project.id}?conversation=${conversationId}`), 303);
    }
  } catch (error) {
    const known = [ReportError, RunActiveError, TerminalProjectError].some((type) => error instanceof type);
    if (!known) console.error("Report action failed:", error);
    const message = known ? (error as Error).message : "That did not work. Try again.";
    return NextResponse.redirect(appUrl(`${page}?error=${encodeURIComponent(message)}`), 303);
  }
  return NextResponse.redirect(appUrl(page), 303);
}
