/**
 * Turns a report into a task: a plan run, which reads the code and proposes a fix for the owner to
 * approve. It has no shell, web or external tools, so a hostile report has nothing to act with.
 */
import { and, eq } from "drizzle-orm";

import { getDb } from "@/db";
import { projects, reports } from "@/db/schema";
import { getAgentSlots } from "@/lib/agents/slots";
import { getCredential } from "@/lib/agents/keys";
import { visionOf } from "@/lib/agents/vision";
import { mayRunFor } from "@/lib/auth/access";
import { allowedLogins } from "@/lib/config";
import { parseUploads } from "@/lib/images";
import { startRun, type RunDeps } from "@/lib/runs/engine";

import { claimAutoRun, fixRequest, ReportError, type Report } from "./index";
import { msg } from "@/lib/i18n";

/** Per run, within the project's own limits. */
const MAX_TOKENS = 300_000;

async function seesImages({ db }: RunDeps, projectId: string, userId: string) {
  const slot = (await getAgentSlots(db, projectId, userId)).find((s) => s.slot === "orchestrator")!;
  const credential = await getCredential(db, userId, slot.provider);
  return Boolean(credential) && (await visionOf(slot, credential!).catch(() => false)) === true;
}

export async function startFix(report: Report, deps: RunDeps = { db: getDb() }) {
  const { db } = deps;
  const [project] = await db.select().from(projects).where(eq(projects.id, report.projectId));
  if (!(await mayRunFor(db, project.userId, allowedLogins()))) throw new ReportError(msg("The project's user no longer has access."));
  // Claimed, so that two clicks cannot start two runs.
  const [claimed] = await db.update(reports).set({ status: "sent" })
    .where(and(eq(reports.id, report.id), eq(reports.status, "new"))).returning();
  if (!claimed) throw new ReportError(msg("This report already has a task."));
  try {
    const images = report.screenshot && (await seesImages(deps, project.id, project.userId))
      ? parseUploads([{ name: "screenshot", data: report.screenshot }]) ?? [] : [];
    const started = await startRun({ ...deps, unattended: true, untrusted: true }, {
      projectId: project.id, userId: project.userId, mode: "plan", message: fixRequest(report), images,
      title: `${report.kind === "bug" ? "Bug report" : "App error"}: ${report.message.split("\n")[0]}`.slice(0, 80),
      limits: { maxTokens: MAX_TOKENS, maxUsd: null }, actor: "Error report",
    });
    await db.update(reports).set({ conversationId: started.conversationId }).where(eq(reports.id, report.id));
    return started;
  } catch (error) {
    await db.update(reports).set({ status: "new" }).where(eq(reports.id, report.id));
    throw error;
  }
}

/** For a new error on a key that may start runs. A run that cannot start leaves the report for the owner. */
export async function autoFix(report: Report, deps: RunDeps = { db: getDb() }) {
  if (report.kind !== "error") return;
  const [project] = await deps.db.select({ kind: projects.kind }).from(projects).where(eq(projects.id, report.projectId));
  if (project.kind === "terminal" || !(await claimAutoRun(deps.db, report))) return;
  try {
    return await startFix(report, deps);
  } catch (error) {
    console.error("Could not start a run for a report:", error instanceof Error ? error.message : error);
    await deps.db.update(reports).set({ autoRunAt: null }).where(eq(reports.id, report.id));
  }
}
