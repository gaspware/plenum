import { deleteNote, listNotes, NoteError, saveNote } from "@/lib/memory";
import { isKind } from "@/lib/memory/rules";
import { ownProject } from "@/lib/runs/own-project";

type Context = RouteContext<"/api/projects/[id]/memory">;

export async function GET(_: Request, { params }: Context) {
  const own = await ownProject((await params).id, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  return Response.json(await listNotes(own.db, own.project.id));
}

/** Adds a note, or changes the one with `id`, and answers with the new list. */
export async function POST(request: Request, { params }: Context) {
  const own = await ownProject((await params).id, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  const { id, kind, text } = (await request.json().catch(() => null)) ?? {};
  if ((id !== undefined && typeof id !== "string") || !isKind(kind) || typeof text !== "string") {
    return new Response("Invalid note", { status: 400 });
  }
  try {
    await saveNote(own.db, own.project.id, { id, kind, text, agent: null });
  } catch (error) {
    if (error instanceof NoteError) return new Response(error.message, { status: 400 });
    throw error;
  }
  return Response.json(await listNotes(own.db, own.project.id));
}

export async function DELETE(request: Request, { params }: Context) {
  const own = await ownProject((await params).id, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  const id = (await request.json().catch(() => null))?.id;
  if (typeof id !== "string") return new Response("Invalid note", { status: 400 });
  await deleteNote(own.db, own.project.id, id);
  return Response.json(await listNotes(own.db, own.project.id));
}
