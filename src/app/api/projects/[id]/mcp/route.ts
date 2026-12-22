import type { Db } from "@/db";
import { chooseTools, deleteServer, listServers, McpError, refreshServer, saveServer } from "@/lib/mcp";
import { ownProject } from "@/lib/runs/own-project";

type Context = RouteContext<"/api/projects/[id]/mcp">;
type Body = Record<string, unknown>;

const str = (value: unknown) => (typeof value === "string" ? value : "");
const isNames = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((v) => typeof v === "string");

/** Runs one change and answers with the new list. */
async function change(request: Request, { params }: Context, apply: (db: Db, projectId: string, body: Body) => unknown) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return new Response("Invalid request", { status: 400 });
  try {
    await apply(own.db, own.project.id, body as Body);
  } catch (error) {
    if (error instanceof McpError) return new Response(error.message, { status: 400 });
    throw error;
  }
  return Response.json(await listServers(own.db, own.project.id));
}

/** Adds a server, or changes the one with the given id. */
export const POST = (request: Request, context: Context) =>
  change(request, context, (db, projectId, b) => saveServer(db, projectId, {
    id: str(b.id) || undefined, name: str(b.name), url: str(b.url), headerName: str(b.headerName), value: str(b.value),
  }));

/** Turns a server or its tools on or off, or reads its tools again. */
export const PATCH = (request: Request, context: Context) =>
  change(request, context, (db, projectId, b) =>
    b.refresh === true
      ? refreshServer(db, projectId, str(b.id))
      : chooseTools(db, projectId, str(b.id), {
          enabled: typeof b.enabled === "boolean" ? b.enabled : undefined,
          on: isNames(b.on) ? b.on : undefined,
        }));

export const DELETE = (request: Request, context: Context) =>
  change(request, context, (db, projectId, b) => deleteServer(db, projectId, str(b.id)));
