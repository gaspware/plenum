/**
 * What a project chose for its containers: services on the sandbox's network, and an image of its
 * own for the sandbox. An image of its own gets Plenum's tools (node, ripgrep, the language
 * servers) from volumes filled by the default image, and has to bring git.
 */
import { eq, or, sql } from "drizzle-orm";

import { getDb } from "@/db";
import { projects, workspaces } from "@/db/schema";
import { isServiceId, SERVICE_IDS, SERVICES, type ServiceId } from "@/lib/environment/catalog";

import type { Docker } from "./docker";
import { WORKSPACE } from "./paths";

const SERVICE_LABEL = "plenum.service";
const SERVICE_MEMORY = 512 * 1024 * 1024;
const TOOLS = "/opt/plenum/bin";

export type Environment = {
  image: string | null;
  services: ServiceId[];
  /** The computer that is to run a Docker daemon for the sandbox, if the project wants one. */
  dockerOn: string | null;
};

export async function environmentOf(checkout: string): Promise<Environment> {
  // Sandbox tests run without a database.
  if (!process.env.DATABASE_URL) return { image: null, services: [], dockerOn: null };
  const [project] = await getDb().select({ image: projects.sandboxImage, services: projects.services, docker: projects.docker, runnerId: projects.runnerId })
    .from(projects)
    .where(or(eq(projects.id, checkout), sql`${projects.id} in (select ${workspaces.projectId} from ${workspaces} where ${workspaces.id} = ${checkout})`))
    .limit(1);
  return {
    image: project?.image ?? null,
    services: (project?.services ?? []).filter(isServiceId),
    dockerOn: project?.docker ? project.runnerId : null,
  };
}

export const serviceNames = (service: ServiceId, checkout: string) => ({
  container: `plenum-svc-${service}-${checkout.toLowerCase()}`,
  volume: `plenum-data-${service}-${checkout.toLowerCase()}`,
});

type Inspect = { Id: string; State?: { Running: boolean }; Config?: { Env?: string[] } };
const inspect = (docker: Docker, path: string) =>
  docker.call<Inspect & { message?: string }>("GET", `${path}/json`, undefined, [404]).then((found) => (found?.Id ? found : undefined));

/** Downloads an image unless the host has it. */
export async function ensureImage(docker: Docker, image: string) {
  const found = await inspect(docker, `/images/${image}`);
  if (found) return found;
  await docker.pull(image);
  return (await inspect(docker, `/images/${image}`))!;
}

type Host = (network: string, mounts: { Type: string; Source: string; Target: string; ReadOnly?: boolean }[], memory: number) => object;

/** Starts the services that are not running, on `network`, and waits until new ones answer. */
export async function startServices(docker: Docker, checkout: string, network: string, services: ServiceId[], host: Host) {
  for (const id of services) {
    const service = SERVICES[id];
    const names = serviceNames(id, checkout);
    let found = await inspect(docker, `/containers/${names.container}`);
    if (!found) {
      await ensureImage(docker, service.image);
      const Labels = { [SERVICE_LABEL]: checkout, "plenum.project": checkout };
      await docker.call("POST", "/volumes/create", { Name: names.volume, Labels });
      await docker.call("POST", `/containers/create?name=${names.container}`, {
        Image: service.image,
        User: service.user,
        Env: service.env,
        Cmd: service.cmd,
        Labels,
        HostConfig: host(network, [{ Type: "volume", Source: names.volume, Target: service.data }], SERVICE_MEMORY),
        NetworkingConfig: { EndpointsConfig: { [network]: { Aliases: service.aliases } } },
      }, [409]);
    }
    if (found?.State?.Running) continue;
    await docker.call("POST", `/containers/${names.container}/start`);
    await ready(docker, names.container, service.ready);
    found = undefined;
  }
}

/** A first start creates the database, which takes a while. A service that never answers is left to show its own errors. */
async function ready(docker: Docker, container: string, command: string[]) {
  for (const end = Date.now() + 60_000; Date.now() < end; await new Promise((done) => setTimeout(done, 500))) {
    const result = await docker.exec(container, { Cmd: command }, { maxOutputBytes: 1024, signal: AbortSignal.timeout(15_000) })
      .catch(() => null);
    if (result?.exitCode === 0) return;
  }
}

/** Puts the services on a second network too, where a terminal agent's container runs. */
export async function connectServices(docker: Docker, checkout: string, network: string, services: ServiceId[]) {
  for (const id of services) {
    // 403: already connected.
    await docker.call("POST", `/networks/${network}/connect`,
      { Container: serviceNames(id, checkout).container, EndpointConfig: { Aliases: SERVICES[id].aliases } }, [403]);
  }
}

/** Stops the services of checkouts where neither the sandbox nor a terminal agent runs. */
export async function stopUnusedServices(docker: Docker, only?: string) {
  const list = async (label: string) => {
    const filters = encodeURIComponent(JSON.stringify({ label: [label], status: ["running"] }));
    return (await docker.call<{ Names: string[]; Labels?: Record<string, string> }[]>("GET", `/containers/json?filters=${filters}`)) ?? [];
  };
  const running = await list(only ? `${SERVICE_LABEL}=${only}` : SERVICE_LABEL);
  if (!running.length) return;
  const used = new Set([
    ...(await list("plenum.project")).filter((c) => !c.Labels?.[SERVICE_LABEL]).map((c) => c.Labels?.["plenum.project"]),
    ...(await list("plenum.claude")).map((c) => c.Labels?.["plenum.claude"]),
  ]);
  for (const container of running) {
    if (!used.has(container.Labels?.[SERVICE_LABEL])) {
      // By name: the Docker proxy knows Plenum's containers by it.
      await docker.call("POST", `/containers/${container.Names[0].slice(1)}/stop?t=10`, undefined, [404]);
    }
  }
}

export async function removeServices(docker: Docker, checkout: string) {
  for (const id of SERVICE_IDS) {
    await docker.call("DELETE", `/containers/${serviceNames(id, checkout).container}?force=true`, undefined, [404]);
  }
}

export async function removeServiceData(docker: Docker, checkout: string) {
  for (const id of SERVICE_IDS) await docker.call("DELETE", `/volumes/${serviceNames(id, checkout).volume}`, undefined, [404]);
}

/**
 * What differs in the sandbox's container when a project has an image of its own. Volumes take the
 * content and ownership of the directory they are first mounted on, so a container of the default
 * image, never started, fills the tool volumes and gives an empty workspace to the sandbox's user.
 * The sandbox must then not copy from its own image (NoCopy): an empty volume would become root's.
 */
export async function ownImage(
  docker: Docker,
  image: string,
  defaultImage: string,
  { workspace, seed, network }: { workspace: string; seed: string; network: string },
  host: Host,
) {
  const found = await ensureImage(docker, image);
  const { Id } = await ensureImage(docker, defaultImage);
  const version = Id.replace("sha256:", "").slice(0, 12);
  const tools = [
    { Type: "volume", Source: `plenum-tools-lib-${version}`, Target: "/usr/local/lib/plenum", ReadOnly: true },
    { Type: "volume", Source: `plenum-tools-bin-${version}`, Target: TOOLS, ReadOnly: true },
  ];
  await docker.call("POST", `/containers/create?name=${seed}`, {
    Image: defaultImage,
    HostConfig: host(network,
      [{ Type: "volume", Source: workspace, Target: WORKSPACE }, tools[0], { ...tools[1], Target: "/usr/local/bin" }],
      SERVICE_MEMORY),
  }, [409]);
  await docker.call("DELETE", `/containers/${seed}?force=true`, undefined, [404]);
  const path = found.Config?.Env?.find((v) => v.startsWith("PATH="))?.slice(5)
    || "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";
  return {
    workspace: { Type: "volume", Source: workspace, Target: WORKSPACE, VolumeOptions: { NoCopy: true } },
    tools,
    // The image's own programs come first. HOME has to be writable, whatever users the image has.
    env: [`PATH=${path}:${TOOLS}`, "HOME=/tmp"],
    config: { Image: image, User: "1000:1000", Entrypoint: [""], Healthcheck: { Test: ["NONE"] } },
  };
}
