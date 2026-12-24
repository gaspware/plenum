import { searchConversations } from "@/lib/runs/conversations";
import { ownProject } from "@/lib/runs/own-project";

export async function GET(request: Request, { params }: RouteContext<"/api/projects/[id]/chats">) {
  const own = await ownProject((await params).id, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  const query = new URL(request.url).searchParams.get("q")?.trim() ?? "";
  if (query.length < 2 || query.length > 200) return Response.json([]);
  return Response.json(await searchConversations(own.db, own.project.id, query));
}
