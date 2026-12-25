import { eq } from "drizzle-orm";

import { runs } from "@/db/schema";
import { BudgetError } from "@/lib/agents/budget";
import { AssetError, assetSources, generateAsset } from "@/lib/assets/generate";
import { assetKind, assetType, extension, IMAGE_PROVIDERS, MAX_ASSET_BYTES, MAX_UPLOAD_BYTES } from "@/lib/assets/shared";
import { ownCheckout } from "@/lib/runs/own-project";
import { Sandboxes } from "@/sandbox";
import { SandboxLimitError } from "@/sandbox/limit";
import { PathError } from "@/sandbox/paths";
import { msg } from "@/lib/i18n";

type Context = RouteContext<"/api/projects/[id]/asset">;

const failed = (error: unknown) => {
  if (error instanceof SandboxLimitError) return new Response(error.message, { status: 503 });
  const known = error instanceof AssetError || error instanceof BudgetError || error instanceof PathError;
  if (!known) console.error("Asset request failed:", error);
  return new Response(known ? error.message : msg("The request failed."), { status: known ? 400 : 500 });
};

async function open(request: Request, { params }: Context) {
  const own = await ownCheckout((await params).id, request, "editor");
  if (!own) return null;
  const sandbox = new Sandboxes();
  await sandbox.ensure(own.project.workspace);
  return { ...own, sandbox, path: new URL(request.url).searchParams.get("path") };
}

/** One asset's bytes. Without `path`, what can be generated here. */
export async function GET(request: Request, context: Context) {
  try {
    const own = await open(request, context);
    if (!own) return new Response("Not found", { status: 404 });
    if (own.path === null) return Response.json(await assetSources(own.db, own.project.userId));
    if (!assetKind(own.path)) return new Response(msg("Not an asset"), { status: 400 });
    const data = await own.sandbox.readFile(own.project.workspace, own.path, MAX_ASSET_BYTES).catch(() => null);
    if (!data) return new Response(msg("Missing, or larger than 16 MB."), { status: 404 });
    return new Response(new Uint8Array(data), {
      headers: {
        "content-type": assetType(own.path),
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        // The file comes from the repository: opened on its own, an SVG must not run or load anything.
        "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      },
    });
  } catch (error) {
    return failed(error);
  }
}

/** Replaces an existing asset with the request's body. */
export async function PUT(request: Request, context: Context) {
  try {
    const own = await open(request, context);
    if (!own) return new Response("Not found", { status: 404 });
    if (!own.path || !assetKind(own.path) || own.path.split("/").includes(".git")) {
      return new Response(msg("Not an asset"), { status: 400 });
    }
    const data = Buffer.from(await request.arrayBuffer());
    if (!data.length || data.length > MAX_UPLOAD_BYTES) return new Response(msg("Choose a file of at most 9 MB."), { status: 413 });
    await own.sandbox.writeFile(own.project.workspace, own.path, data, undefined, MAX_UPLOAD_BYTES);
    return new Response(null, { status: 204 });
  } catch (error) {
    return failed(error);
  }
}

/** Generates an image or a sound. It counts against every limit, as a run of its own. */
export async function POST(request: Request, context: Context) {
  const body = await request.json().catch(() => null);
  const { kind, path, prompt, provider, transparent, seconds, loop } = body ?? {};
  if ((kind !== "image" && kind !== "sound") || typeof path !== "string" || !extension(path) || typeof prompt !== "string") {
    return new Response("Invalid request", { status: 400 });
  }
  try {
    const own = await open(request, context);
    if (!own) return new Response("Not found", { status: 404 });
    const workspaceId = own.project.workspace !== own.project.id ? own.project.workspace : null;
    // Already over, so it does not take the checkout the way a running one does.
    const [run] = await own.db.insert(runs).values({ projectId: own.project.id, workspaceId }).returning();
    try {
      return Response.json(await generateAsset({
        db: own.db, projectId: own.project.id, runId: run.id, sandbox: own.sandbox, checkout: own.project.workspace,
        signal: request.signal,
        request: {
          kind, path, prompt, provider: IMAGE_PROVIDERS.find((p) => p === provider),
          transparent: transparent === true, loop: loop === true, seconds: Number(seconds) || undefined,
        },
      }));
    } catch (error) {
      // Nothing was spent under this run, so it need not stay.
      if (error instanceof AssetError) await own.db.delete(runs).where(eq(runs.id, run.id));
      throw error;
    }
  } catch (error) {
    return failed(error);
  }
}
