import { ask, forget, KINDS, LANGUAGES, MissingServerError, type Question } from "@/lib/lsp/server";
import { isRunActive } from "@/lib/runs/engine";
import { ownCheckout } from "@/lib/runs/own-project";
import { Sandboxes } from "@/sandbox";
import { SandboxLimitError } from "@/sandbox/limit";
import { msg } from "@/lib/i18n";

const MAX_TEXT = 2 * 1024 * 1024;

const supported = (path: unknown): path is string =>
  typeof path === "string" && path.length <= 4096 && Object.hasOwn(LANGUAGES, path.slice(path.lastIndexOf(".") + 1).toLowerCase());

/**
 * One question about a file (see `ask`). `close` drops what was sent for it, and `update` recreates
 * a sandbox whose image is too old.
 */
export async function POST(request: Request, { params }: RouteContext<"/api/projects/[id]/lsp">) {
  const own = await ownCheckout((await params).id, request, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null);
  const checkout = own.project.workspace;
  const sandbox = new Sandboxes();
  try {
    if (body?.kind === "update") {
      if (isRunActive(checkout)) return new Response(msg("Wait for the agent to finish first."), { status: 409 });
      await sandbox.upgrade(checkout);
      return new Response(null, { status: 204 });
    }
    const { kind, path, text, position, newName, unsaved } = body ?? {};
    if (kind === "close" && supported(path)) {
      await forget(checkout, path);
      return new Response(null, { status: 204 });
    }
    if (!KINDS.includes(kind) || !supported(path) || typeof text !== "string" || text.length > MAX_TEXT) {
      return new Response("Invalid request", { status: 400 });
    }
    const question: Question = {
      kind, path, text, position: position ?? { line: 0, character: 0 },
      newName: typeof newName === "string" ? newName.slice(0, 200) : undefined,
      unsaved: Array.isArray(unsaved) ? unsaved.filter((p) => typeof p === "string") : [],
    };
    return Response.json(await ask(sandbox, checkout, question));
  } catch (error) {
    // 412 tells the editor to offer an update of the sandbox.
    const status = error instanceof MissingServerError ? 412 : error instanceof SandboxLimitError ? 503 : 400;
    return new Response(error instanceof Error ? error.message : "Request failed", { status });
  }
}
