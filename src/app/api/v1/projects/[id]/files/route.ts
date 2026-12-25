import { apiProject, notFound } from "@/lib/api-v1";
import { handleImport } from "@/lib/import";
import { findConversation } from "@/lib/runs/engine";
import { checkoutOf, prepareCheckout } from "@/lib/workspaces";
import { Sandboxes } from "@/sandbox";

/** Imports files into the project's first checkout, or into that of `?conversation=`. */
export async function POST(request: Request, { params }: RouteContext<"/api/v1/projects/[id]/files">) {
  const found = await apiProject(request, (await params).id, "editor");
  if (found instanceof Response) return found;
  const { db, project } = found;
  const id = new URL(request.url).searchParams.get("conversation");
  const conversation = id ? await findConversation(db, project.id, id) : null;
  if (id && !conversation) return notFound();
  const checkout = await checkoutOf(db, project, conversation?.workspaceId);
  await prepareCheckout(db, checkout);
  return handleImport(request, new Sandboxes(), checkout.workspace);
}
