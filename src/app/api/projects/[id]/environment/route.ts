import { and, eq } from "drizzle-orm";

import { projects, runs, workspaces } from "@/db/schema";
import { ANDROID_IMAGE, imageProblem, isServiceId, SERVICES } from "@/lib/environment/catalog";
import { allowsDocker } from "@/lib/runners/hub";
import { ownProject } from "@/lib/runs/own-project";
import { Sandboxes } from "@/sandbox";
import { androidConfig, sandboxConfig } from "@/sandbox/config";
import { DockerError } from "@/sandbox/docker";
import { ensureImage } from "@/sandbox/environment";
import { dockerFor, RunnerError } from "@/sandbox/placement";
import { msg } from "@/lib/i18n";

/** `{ image, services, docker }`: what the project's containers are made of. */
export async function POST(request: Request, { params }: RouteContext<"/api/projects/[id]/environment">) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const { db, project } = own;
  const body = await request.json().catch(() => null);
  const image: unknown = body?.image;
  const services: unknown = body?.services;
  if (!(image === null || typeof image === "string") || !Array.isArray(services) || !services.every(isServiceId)) {
    return new Response("Invalid request", { status: 400 });
  }
  const wantsDocker = body.docker === true;
  if (wantsDocker && !(project.runnerId && allowsDocker(project.runnerId))) {
    return new Response(msg("Docker needs a project that runs on your own computer, with PLENUM_ALLOW_DOCKER=1."), { status: 409 });
  }
  const android = image === ANDROID_IMAGE;
  if (android && !androidConfig().enabled) return new Response(msg("Android builds are not turned on for this server."), { status: 400 });
  const bad = image === null || android ? null : imageProblem(image, process.env.SANDBOX_REGISTRIES);
  if (bad) return new Response(bad, { status: 400 });
  const running = () => db.select({ id: runs.id }).from(runs)
    .where(and(eq(runs.projectId, project.id), eq(runs.status, "running"))).limit(1);
  const busy = () => new Response(msg("Stop the running tasks first, or wait for them."), { status: 409 });
  if ((await running()).length) return busy();
  // Downloaded now, so that a mistake shows here and no task waits for it.
  try {
    const docker = await dockerFor(project.id, sandboxConfig());
    for (const each of [...(image && !android ? [image] : []), ...services.map((id) => SERVICES[id].image)]) {
      await ensureImage(docker, each);
    }
  } catch (error) {
    console.error("Could not download an image:", (error as Error).message);
    if (error instanceof RunnerError) return new Response(error.message, { status: 409 });
    return new Response(
      error instanceof DockerError && error.status === 403
        ? msg("The Docker socket proxy does not allow images yet. Redeploy with the current Compose file.")
        : msg("Could not download the image. Check its name, and that it is public."),
      { status: 400 },
    );
  }
  if ((await running()).length) return busy();
  await db.update(projects).set({ sandboxImage: image, services: [...new Set(services)], docker: wantsDocker }).where(eq(projects.id, project.id));
  // Containers are made again with the new setting. Files and service data stay.
  const others = await db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.projectId, project.id));
  const sandboxes = new Sandboxes();
  for (const id of new Set([project.id, ...others.map((w) => w.id)])) await sandboxes.reset(id);
  return new Response(null, { status: 204 });
}
