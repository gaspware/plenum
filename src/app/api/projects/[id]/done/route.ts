import { eq } from "drizzle-orm";

import { projects } from "@/db/schema";
import { parseDoneRules } from "@/lib/done/rules";
import { ownProject } from "@/lib/runs/own-project";

/** Saves the definition of done. */
export async function PUT(request: Request, { params }: RouteContext<"/api/projects/[id]/done">) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const doneRules = parseDoneRules(await request.json().catch(() => null));
  await own.db.update(projects).set({ doneRules }).where(eq(projects.id, own.project.id));
  return Response.json({});
}
