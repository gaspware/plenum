import { getDb } from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { github } from "@/lib/github";
import { githubApp } from "@/lib/github-app";
import { listBranches, ProjectError } from "@/lib/projects/create";

export async function GET(_: Request, { params }: RouteContext<"/api/repositories/[id]/branches">) {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  const id = Number((await params).id);
  try {
    return Response.json(await listBranches({ db: getDb(), github, app: githubApp }, user.id, id));
  } catch (error) {
    if (error instanceof ProjectError) return new Response("Not found", { status: 404 });
    console.error("Listing branches failed:", error instanceof Error ? error.message : error);
    return new Response("Could not list branches", { status: 502 });
  }
}
