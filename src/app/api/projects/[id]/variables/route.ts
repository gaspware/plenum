import { ownProject } from "@/lib/runs/own-project";
import { deleteVariable, listVariables, saveVariables, VariableError } from "@/lib/variables";
import type { Entry } from "@/lib/variables/rules";

type Context = RouteContext<"/api/projects/[id]/variables">;

const isEntry = (e: Partial<Entry> | null): e is Entry =>
  typeof e?.name === "string" && typeof e.value === "string" && typeof e.secret === "boolean";

/** Adds or replaces variables, and answers with the new list. */
export async function POST(request: Request, { params }: Context) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const entries = (await request.json().catch(() => null))?.entries;
  if (!Array.isArray(entries) || !entries.length || !entries.every(isEntry)) {
    return new Response("Invalid variables", { status: 400 });
  }
  try {
    await saveVariables(own.db, own.project.id, entries);
  } catch (error) {
    if (error instanceof VariableError) return new Response(error.message, { status: 400 });
    throw error;
  }
  return Response.json(await listVariables(own.db, own.project.id));
}

export async function DELETE(request: Request, { params }: Context) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const name = (await request.json().catch(() => null))?.name;
  if (typeof name !== "string") return new Response("Invalid name", { status: 400 });
  await deleteVariable(own.db, own.project.id, name);
  return Response.json(await listVariables(own.db, own.project.id));
}
