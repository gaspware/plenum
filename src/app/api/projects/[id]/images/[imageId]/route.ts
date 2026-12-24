import { findProjectImage } from "@/lib/images";
import { ownProject } from "@/lib/runs/own-project";

export async function GET(_request: Request, { params }: RouteContext<"/api/projects/[id]/images/[imageId]">) {
  const { id, imageId } = await params;
  const own = await ownProject(id, "editor");
  const image = own && (await findProjectImage(own.db, own.project.id, imageId));
  if (!image) return new Response("Not found", { status: 404 });
  return new Response(Buffer.from(image.data, "base64"), {
    headers: {
      "content-type": image.mediaType,
      "cache-control": "private, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    },
  });
}
