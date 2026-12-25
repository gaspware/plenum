import { getDb } from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { withForge } from "@/lib/forges";
import { github } from "@/lib/github";
import { githubApp } from "@/lib/github-app";
import { listBranches, ProjectError } from "@/lib/projects/create";
import { msg } from "@/lib/i18n";

export async function GET(request: Request, { params }: RouteContext<"/api/repositories/[id]/branches">) {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  const id = Number((await params).id);
  try {
    const forge = new URL(request.url).searchParams.get("forge") ?? "github";
    const deps = withForge({ db: getDb(), github, app: githubApp }, forge, user.id);
    return Response.json(await listBranches(deps, user.id, id));
  } catch (error) {
    if (error instanceof ProjectError) return new Response("Not found", { status: 404 });
    console.error("Listing branches failed:", error instanceof Error ? error.message : error);
    return new Response(msg("Could not list branches"), { status: 502 });
  }
}
