import { BlockedAddressError } from "@/lib/agents/guarded-fetch";
import { recordAudit } from "@/lib/audit";
import { getTarget, preview, publicTarget, readHostKey, removeTarget, saveTarget, trustHost, upload, digest, type Target } from "@/lib/deploy/sftp";
import { readFolder, UploadError } from "@/lib/deploy/sftp-files";
import { ownCheckout, ownProject } from "@/lib/runs/own-project";
import { Sandboxes } from "@/sandbox";
import { SandboxLimitError } from "@/sandbox/limit";
import { withWriteLock } from "@/sandbox/lock";
import { PathError, workspacePath } from "@/sandbox/paths";
import { msg } from "@/lib/i18n";

type Context = RouteContext<"/api/projects/[id]/sftp">;

const text = (value: unknown, max: number) => (typeof value === "string" && value.length <= max ? value.trim() : "");
const invalid = (message = "Invalid request") => new Response(message, { status: 400 });

export async function GET(_: Request, { params }: Context) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const target = await getTarget(own.db, own.project.id);
  return Response.json({ target: target && publicTarget(target) });
}

function parseTarget(body: Record<string, unknown>) {
  const host = text(body.host, 253).toLowerCase();
  const port = Number(body.port);
  const username = text(body.username, 200);
  const remoteDir = text(body.remoteDir, 500);
  const auth = body.auth === "key" ? "key" as const : "password" as const;
  if (!/^[a-z0-9.:-]+$/.test(host) || !(Number.isInteger(port) && port > 0 && port < 65536) || !username) return null;
  if (!remoteDir || remoteDir.split("/").includes("..")) return null;
  // Not trimmed: a password may begin or end with a space.
  const secret = typeof body.secret === "string" && body.secret.length <= 20_000 ? body.secret : "";
  const passphrase = typeof body.passphrase === "string" ? body.passphrase.slice(0, 500) : "";
  return {
    host, port, username, remoteDir, auth, secret, passphrase,
    folder: workspacePath(text(body.folder, 500)), exclude: text(body.exclude, 5_000),
  };
}

async function files(id: string, request: Request, target: Target) {
  const own = await ownCheckout(id, request);
  if (!own) throw new UploadError(msg("That task was not found."));
  const sandbox = new Sandboxes();
  await sandbox.ensure(own.project.workspace);
  const found = await readFolder(sandbox, own.project.workspace, target.folder, target.exclude);
  if (!found.length) throw new UploadError(msg("There is nothing to upload in that folder."));
  return { files: found, branch: own.project.workingBranch };
}

/** `action`: save, remove, key, trust, preview or deploy. Deploying needs what the preview showed. */
export async function POST(request: Request, { params }: Context) {
  const id = (await params).id;
  const own = await ownProject(id);
  if (!own) return new Response("Not found", { status: 404 });
  const { db, project } = own;
  const body = await request.json().catch(() => null);
  const action = body?.action;
  try {
    if (action === "save") {
      const input = parseTarget(body);
      if (!input) return invalid("Check the server, port, user and remote folder.");
      await saveTarget(db, project.id, input);
      return Response.json({});
    }
    if (action === "remove") {
      await removeTarget(db, project.id);
      return Response.json({});
    }
    const target = await getTarget(db, project.id);
    if (!target) return invalid("Set up the server first.");
    if (action === "key") return Response.json({ hostKey: await readHostKey(target.host, target.port) });
    if (action === "trust") {
      // Only the key the server has now, which is the one the user was shown.
      if (body.hostKey !== (await readHostKey(target.host, target.port))) return invalid("The server's key has changed.");
      await trustHost(db, project.id, body.hostKey);
      return Response.json({});
    }
    if (action !== "preview" && action !== "deploy") return invalid();
    return await withWriteLock(`sftp:${project.id}`, async () => {
      const found = await files(id, request, target);
      if (action === "preview") return Response.json({ ...(await preview(target, found.files)), branch: found.branch });
      if (body.confirmed !== true || body.digest !== digest(target, found.files)) {
        return new Response(msg("The files or settings changed. Look at the list again."), { status: 409 });
      }
      const count = await upload(target, found.files);
      await recordAudit(db, project, "deploy", `SFTP ${target.host}:${target.remoteDir}, ${count} files from ${found.branch}`, own.user.login);
      return Response.json({ count });
    });
  } catch (error) {
    if (error instanceof UploadError || error instanceof BlockedAddressError || error instanceof PathError) {
      return new Response(error.message, { status: 502 });
    }
    if (error instanceof SandboxLimitError) return new Response(error.message, { status: 503 });
    throw error;
  }
}
