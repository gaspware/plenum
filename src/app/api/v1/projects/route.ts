import { apiUser, unauthorized } from "@/lib/api-v1";
import { listProjects } from "@/lib/projects/create";
import { listSharedProjects } from "@/lib/projects/sharing";

export async function GET(request: Request) {
  const found = await apiUser(request);
  if (!found) return unauthorized();
  const own = await listProjects(found.db, found.user.id);
  return Response.json([
    ...own.map(({ id, repository }) => ({ id, repository, role: "owner" })),
    ...(await listSharedProjects(found.db, found.user.id)),
  ]);
}
