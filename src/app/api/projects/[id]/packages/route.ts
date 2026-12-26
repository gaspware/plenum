import { recordAudit } from "@/lib/audit";
import { PackageError } from "@/lib/packages/archive";
import { readToken, removeToken, savedRegistries, saveToken } from "@/lib/packages";
import { describePackage, publishPackage } from "@/lib/packages/registries";
import { isRegistry, registryFor } from "@/lib/packages/rules";
import { ownCheckout, ownProject } from "@/lib/runs/own-project";
import { Sandboxes } from "@/sandbox";
import { SandboxLimitError } from "@/sandbox/limit";
import { readOutput } from "@/sandbox/outputs";
import { PathError } from "@/sandbox/paths";
import { msg } from "@/lib/i18n";

type Context = RouteContext<"/api/projects/[id]/packages">;

const MAX_PACKAGE = 90 * 1024 * 1024;
const invalid = (message = "Invalid request") => new Response(message, { status: 400 });

export async function GET(_: Request, { params }: Context) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  return Response.json({ registries: await savedRegistries(own.db, own.project.id) });
}

/** `action`: save, remove, inspect or publish. Publishing needs what inspecting showed. */
export async function POST(request: Request, { params }: Context) {
  const id = (await params).id;
  const own = await ownProject(id);
  if (!own) return new Response("Not found", { status: 404 });
  const { db, project } = own;
  const body = await request.json().catch(() => null);
  const action = body?.action;

  if (action === "save" || action === "remove") {
    if (!isRegistry(body.registry)) return invalid();
    if (action === "remove") await removeToken(db, project.id, body.registry);
    else {
      const token = typeof body.token === "string" ? body.token.trim() : "";
      if (!token || token.length > 2000 || /\s/.test(token)) return invalid("Paste the token.");
      await saveToken(db, project.id, body.registry, token);
    }
    return Response.json({});
  }

  const path = typeof body?.path === "string" && body.path.length <= 1000 ? body.path : "";
  const registry = registryFor(path);
  if ((action !== "inspect" && action !== "publish") || !registry) return invalid();
  try {
    const checkout = await ownCheckout(id, request);
    if (!checkout) return new Response("Not found", { status: 404 });
    const sandbox = new Sandboxes();
    await sandbox.ensure(checkout.project.workspace);
    const file = await readOutput(sandbox, checkout.project.workspace, path, MAX_PACKAGE);
    if (!file) return invalid("The file is gone or larger than 90 MB.");
    const found = describePackage(registry, file.name, file.data);
    if (action === "inspect") return Response.json({ ...found, registry });

    // The file the user confirmed, not one an agent has built since.
    if (body.confirmed !== true || body.sha256 !== found.sha256) {
      return new Response(msg("The file changed. Look at it again."), { status: 409 });
    }
    const token = await readToken(db, project.id, registry);
    if (!token) return invalid("Save a token for this registry first.");
    const url = await publishPackage(registry, file.name, file.data, token);
    await recordAudit(db, project, "release", `${registry} ${found.name} ${found.version}`, own.user.login);
    return Response.json({ url });
  } catch (error) {
    if (error instanceof PackageError || error instanceof PathError) return new Response(error.message, { status: 409 });
    if (error instanceof SandboxLimitError) return new Response(error.message, { status: 503 });
    throw error;
  }
}
