import { eq } from "drizzle-orm";

import { projects } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { coolify, CoolifyError, getConnection, isAppId } from "@/lib/deploy/coolify";
import { ownProject } from "@/lib/runs/own-project";
import { msg } from "@/lib/i18n";

type Context = RouteContext<"/api/projects/[id]/deploy">;

async function connect(id: string) {
  const own = await ownProject(id);
  if (!own) return new Response("Not found", { status: 404 });
  const connection = await getConnection(own.db, own.user.id);
  if (!connection) return new Response(msg("Connect Coolify in Settings first."), { status: 409 });
  return { ...own, client: coolify(connection) };
}

async function answer(task: () => Promise<unknown>) {
  try {
    return Response.json(await task());
  } catch (error) {
    if (error instanceof CoolifyError) return new Response(error.message, { status: 502 });
    throw error;
  }
}

/** The chosen application's status and deployments; `?log=<deployment>` or `?log=app` for a log. */
export async function GET(request: Request, { params }: Context) {
  const own = await connect((await params).id);
  if (own instanceof Response) return own;
  const { client, project } = own;
  const log = new URL(request.url).searchParams.get("log");
  const uuid = project.coolifyApp;
  return answer(async () => {
    if (!uuid) return { apps: await client.apps(), chosen: null };
    if (log === "app") return { log: await client.appLog(uuid) };
    const deployments = await client.deployments(uuid);
    // Only this application's deployments, whatever the browser names.
    if (log) return { log: deployments.some((d) => d.id === log) ? await client.deploymentLog(log) : "" };
    return { chosen: await client.app(uuid), deployments };
  });
}

/** `{ app }` chooses (or, with null, forgets) the application; an empty body deploys it. */
export async function POST(request: Request, { params }: Context) {
  const own = await connect((await params).id);
  if (own instanceof Response) return own;
  const { client, db, project } = own;
  const body = await request.json().catch(() => null);
  if (body && "app" in body) {
    const app = typeof body.app === "string" && isAppId(body.app) ? body.app : null;
    await db.update(projects).set({ coolifyApp: app }).where(eq(projects.id, project.id));
    return Response.json({});
  }
  const uuid = project.coolifyApp;
  if (!uuid) return new Response(msg("Choose an application first."), { status: 409 });
  return answer(async () => {
    const id = await client.deploy(uuid);
    await recordAudit(db, project, "deploy", uuid, own.user.login);
    return { id };
  });
}
