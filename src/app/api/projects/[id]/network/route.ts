import { and, eq } from "drizzle-orm";

import { projects, runs, workspaces } from "@/db/schema";
import { decideHost, forgetHost, listHosts } from "@/lib/network/policy";
import { ownProject } from "@/lib/runs/own-project";
import { Sandboxes } from "@/sandbox";
import { msg } from "@/lib/i18n";

type Context = RouteContext<"/api/projects/[id]/network">;

const notFound = () => new Response("Not found", { status: 404 });

export async function GET(_request: Request, { params }: Context) {
  const own = await ownProject((await params).id);
  if (!own) return notFound();
  return Response.json({ ask: own.project.networkAsk, hosts: await listHosts(own.db, own.project.id) });
}

/** `{ ask }` turns asking on or off. `{ host, allowed }` answers a request. */
export async function POST(request: Request, { params }: Context) {
  const own = await ownProject((await params).id);
  if (!own) return notFound();
  const { db, project } = own;
  const body = await request.json().catch(() => null);
  if (typeof body?.host === "string" && typeof body.allowed === "boolean") {
    await decideHost(db, project.id, body.host, body.allowed);
    return new Response(null, { status: 204 });
  }
  if (typeof body?.ask !== "boolean") return new Response("Invalid request", { status: 400 });
  if (body.ask && project.runnerId) return new Response(msg("This works only for projects that run on the server."), { status: 409 });
  const [busy] = await db.select({ id: runs.id }).from(runs)
    .where(and(eq(runs.projectId, project.id), eq(runs.status, "running"))).limit(1);
  if (busy) return new Response(msg("Stop the running tasks first, or wait for them."), { status: 409 });
  await db.update(projects).set({ networkAsk: body.ask }).where(eq(projects.id, project.id));
  // Containers and their networks are made again with the new setting. Files stay.
  const others = await db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.projectId, project.id));
  const sandboxes = new Sandboxes();
  for (const id of new Set([project.id, ...others.map((w) => w.id)])) await sandboxes.reset(id);
  return new Response(null, { status: 204 });
}

export async function DELETE(request: Request, { params }: Context) {
  const own = await ownProject((await params).id);
  if (!own) return notFound();
  const host = new URL(request.url).searchParams.get("host");
  if (host) await forgetHost(own.db, own.project.id, host);
  return new Response(null, { status: 204 });
}
