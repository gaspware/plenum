import { exportMarkdown } from "@/lib/runs/conversations";
import { findConversation } from "@/lib/runs/engine";
import { ownProject } from "@/lib/runs/own-project";

export async function GET(request: Request, { params }: RouteContext<"/api/projects/[id]/export">) {
  const own = await ownProject((await params).id, "editor");
  const id = new URL(request.url).searchParams.get("conversation") ?? "";
  const conversation = own && id && (await findConversation(own.db, own.project.id, id));
  if (!own || !conversation) return new Response("Not found", { status: 404 });
  return new Response(await exportMarkdown(own.db, conversation), {
    headers: {
      "content-type": "text/markdown; charset=utf-8",
      "content-disposition": `attachment; filename="conversation-${conversation.id.slice(0, 8)}.md"`,
    },
  });
}
