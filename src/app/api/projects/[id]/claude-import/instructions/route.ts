import { eq } from "drizzle-orm";

import { projects } from "@/db/schema";
import { MAX_CUSTOM_CHARS } from "@/lib/agents/instructions";
import { ownProject } from "@/lib/runs/own-project";
import { msg } from "@/lib/i18n";

/** Saves what the user looked over as the project's instructions. */
export async function POST(request: Request, { params }: RouteContext<"/api/projects/[id]/claude-import/instructions">) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null);
  const custom = typeof body?.text === "string" ? body.text.replaceAll("\r\n", "\n").trim() : "";
  if (!custom || custom.length > MAX_CUSTOM_CHARS) {
    return new Response(msg(`Instructions can have ${MAX_CUSTOM_CHARS} characters.`), { status: 400 });
  }
  const { instructions } = own.project;
  const project = { disabled: instructions.project?.disabled ?? [], custom };
  await own.db.update(projects).set({ instructions: { ...instructions, project } }).where(eq(projects.id, own.project.id));
  return new Response(null, { status: 204 });
}
