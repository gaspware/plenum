import { MissingKeyError, ProviderError } from "@/lib/agents/call";
import { BudgetError } from "@/lib/agents/budget";
import { getGuide, GuideError, setAutoGuide, writeGuide } from "@/lib/guide";
import { getLocale } from "@/lib/i18n/server";
import { ownProject } from "@/lib/runs/own-project";

type Context = RouteContext<"/api/projects/[id]/guide">;

export async function GET(_request: Request, { params }: Context) {
  const own = await ownProject((await params).id, "viewer");
  if (!own) return new Response("Not found", { status: 404 });
  return Response.json(await getGuide(own.db, own.project.id));
}

/** Writes the guide again. */
export async function POST(_request: Request, { params }: Context) {
  const own = await ownProject((await params).id, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  try {
    await writeGuide(own.db, own.project.id, await getLocale());
  } catch (error) {
    if (![GuideError, BudgetError, MissingKeyError, ProviderError].some((type) => error instanceof type)) throw error;
    return new Response((error as Error).message, { status: 409 });
  }
  return Response.json(await getGuide(own.db, own.project.id));
}

export async function PATCH(request: Request, { params }: Context) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null);
  if (typeof body?.auto !== "boolean") return new Response("Invalid request", { status: 400 });
  await setAutoGuide(own.db, own.project.id, body.auto);
  return Response.json(await getGuide(own.db, own.project.id));
}
