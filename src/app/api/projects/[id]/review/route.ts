import type { Db } from "@/db";
import { discoverModels } from "@/lib/agents/discovery";
import { MissingKeyError, ProviderError } from "@/lib/agents/call";
import { isProvider } from "@/lib/agents/models";
import { getAgentSlots, saveAgentSlot } from "@/lib/agents/slots";
import { ChangesError, diffChanges } from "@/lib/changes";
import { suggestInBackground } from "@/lib/learned-rules";
import { getReview, ReviewError, reviewChanges, setFindingStatus } from "@/lib/review";
import { isRunActive } from "@/lib/runs/engine";
import { ownCheckout } from "@/lib/runs/own-project";
import { Sandboxes } from "@/sandbox";
import { msg } from "@/lib/i18n";

type Context = RouteContext<"/api/projects/[id]/review">;
type Own = NonNullable<Awaited<ReturnType<typeof ownCheckout>>>;

/** Checkouts being reviewed, so that a second tab does not pay for the same review. */
const reviewing = new Set<string>();

async function handle(
  request: Request, { params }: Context, action: (own: Own) => Promise<Response>, need: "editor" | "owner" = "editor",
) {
  const own = await ownCheckout((await params).id, request, need);
  if (!own) return new Response("Not found", { status: 404 });
  try {
    return await action(own);
  } catch (error) {
    if (error instanceof ReviewError || error instanceof ChangesError) return new Response(error.message, { status: 409 });
    if (error instanceof MissingKeyError) return new Response(error.message, { status: 422 });
    if (error instanceof ProviderError) return new Response(error.message, { status: 502 });
    throw error;
  }
}

const reviewer = async (db: Db, projectId: string, userId: string) =>
  (await getAgentSlots(db, projectId, userId)).find((s) => s.slot === "reviewer")!;

/** The stored review, the model that does the next one, and the models to choose from. */
export function GET(request: Request, context: Context) {
  return handle(request, context, async ({ db, project }) => {
    const { provider, model } = await reviewer(db, project.id, project.userId);
    const models = (await discoverModels(db, project.userId))
      .flatMap((p) => (p.result.ok ? p.result.models.map((m) => ({ provider: p.provider, model: m })) : []));
    return Response.json({ review: await getReview(db, project), reviewer: { provider, model }, models });
  });
}

export function POST(request: Request, context: Context) {
  return handle(request, context, async ({ db, project }) => {
    if (isRunActive(project.workspace)) return new Response(msg("Wait for the run to finish, or stop it."), { status: 409 });
    if (reviewing.has(project.workspace)) return new Response(msg("A review is already running."), { status: 409 });
    reviewing.add(project.workspace);
    try {
      const { diff } = await diffChanges(new Sandboxes(), project);
      return Response.json(await reviewChanges(db, { project, userId: project.userId, diff, signal: request.signal }));
    } finally {
      reviewing.delete(project.workspace);
    }
  });
}

/** Chooses the review model, which is the Reviewer agent's. */
export function PUT(request: Request, context: Context) {
  return handle(request, context, async ({ db, project }) => {
    const body = await request.json().catch(() => null);
    const provider = String(body?.provider ?? "");
    const model = typeof body?.model === "string" ? body.model.trim() : "";
    if (!isProvider(provider) || !model || model.length > 200) return new Response("Invalid model", { status: 400 });
    const { slot, name } = await reviewer(db, project.id, project.userId);
    await saveAgentSlot(db, project.id, { slot, name, provider, model });
    return new Response(null, { status: 204 });
  }, "owner"); // It changes the Reviewer agent's settings.
}

export function PATCH(request: Request, context: Context) {
  return handle(request, context, async ({ db, project }) => {
    const body = await request.json().catch(() => null);
    const ids = Array.isArray(body?.ids) ? body.ids.filter(Number.isInteger) : [];
    const status = (["open", "sent", "dismissed"] as const).find((s) => s === body?.status);
    if (typeof body?.review !== "string" || !ids.length || !status) return new Response("Invalid request", { status: 400 });
    if (!(await setFindingStatus(db, project, body.review, ids, status))) {
      return new Response(msg("That review was replaced."), { status: 409 });
    }
    if (status === "dismissed") {
      const found = (await getReview(db, project))?.findings.filter((f) => ids.includes(f.id)) ?? [];
      if (found.length) suggestInBackground(db, project.id, { kind: "dismiss", finding: JSON.stringify(found).slice(0, 6_000) });
    }
    return new Response(null, { status: 204 });
  });
}
