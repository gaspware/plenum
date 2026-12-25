import { MAX_REPLACE_FILES, replaceInFiles, searchFiles, searchOptions, type ReplaceTarget } from "@/lib/files/search";
import { ownCheckout } from "@/lib/runs/own-project";
import { Sandboxes } from "@/sandbox";
import { SandboxLimitError } from "@/sandbox/limit";
import { msg } from "@/lib/i18n";

const isTarget = (value: unknown): value is ReplaceTarget => {
  const { path, version } = (value ?? {}) as Record<string, unknown>;
  return typeof path === "string" && path.length > 0 && typeof version === "string";
};

/** A search; with `replacement` and `files`, a replace in those files. */
export async function POST(request: Request, { params }: RouteContext<"/api/projects/[id]/search">) {
  const own = await ownCheckout((await params).id, request, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null);
  const options = searchOptions(body);
  const { replacement, files } = body ?? {};
  const replacing = replacement !== undefined;
  const valid = options && (!replacing || (typeof replacement === "string" && replacement.length <= 10_000 &&
    Array.isArray(files) && files.length <= MAX_REPLACE_FILES && files.every(isTarget)));
  if (!valid) return new Response("Invalid search", { status: 400 });
  const sandbox = new Sandboxes();
  const checkout = own.project.workspace;
  try {
    await sandbox.ensure(checkout);
    return Response.json(replacing
      ? await replaceInFiles(sandbox, checkout, options, replacement, files as ReplaceTarget[])
      : await searchFiles(sandbox, checkout, options));
  } catch (error) {
    const status = error instanceof SandboxLimitError ? 503 : 400;
    return new Response(error instanceof Error ? error.message : msg("The search failed"), { status });
  }
}
