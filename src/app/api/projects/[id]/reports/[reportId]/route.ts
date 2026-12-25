import { findReport } from "@/lib/reports";
import { ownProject } from "@/lib/runs/own-project";

/** A report's screenshot. */
export async function GET(_request: Request, { params }: RouteContext<"/api/projects/[id]/reports/[reportId]">) {
  const { id, reportId } = await params;
  const own = await ownProject(id);
  const report = own && (await findReport(own.db, own.project.id, reportId));
  if (!report?.screenshot) return new Response("Not found", { status: 404 });
  const bytes = Buffer.from(report.screenshot, "base64");
  return new Response(bytes, {
    headers: {
      "content-type": bytes[0] === 0xff ? "image/jpeg" : "image/png",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "cache-control": "private, no-store",
    },
  });
}
