/**
 * The networks containers run on. Where a project asks before new websites, its network has no way
 * out, and the egress service (egress/proxy.mjs) is attached to it: the only route to the internet.
 */
import type { AgentId } from "@/lib/terminal/agents";
import { asksFirst, proxyUrl } from "@/lib/network/policy";

import type { Docker } from "./docker";
import { msg } from "@/lib/i18n";

const EGRESS_LABEL = "plenum.egress";

async function egressContainer(docker: Docker) {
  const filters = encodeURIComponent(JSON.stringify({ label: [`${EGRESS_LABEL}=1`], status: ["running"] }));
  const [found] = (await docker.call<{ Id: string }[]>("GET", `/containers/json?filters=${filters}`)) ?? [];
  if (!found) throw new Error(msg("Asking before new websites needs the egress service, which is not running."));
  return found.Id;
}

/** Creates the network if missing, and returns the environment the container on it needs. */
export async function createNetwork(
  docker: Docker,
  names: { network: string; bridge: string },
  checkout: string,
  Labels: Record<string, string>,
  agent?: AgentId,
): Promise<string[] | undefined> {
  const ask = await asksFirst(checkout);
  // 409: already exists.
  await docker.call(
    "POST",
    "/networks/create",
    {
      Name: names.network,
      Driver: "bridge",
      Options: { "com.docker.network.bridge.name": names.bridge },
      Labels,
      ...(ask ? { Internal: true } : {}),
    },
    [409],
  );
  if (!ask) return undefined;
  // 403: already connected.
  await docker.call(
    "POST",
    `/networks/${names.network}/connect`,
    { Container: await egressContainer(docker), EndpointConfig: { Aliases: ["egress"] } },
    [403],
  );
  const url = proxyUrl(checkout, agent);
  return [
    `HTTP_PROXY=${url}`, `HTTPS_PROXY=${url}`, `http_proxy=${url}`, `https_proxy=${url}`,
    "NO_PROXY=localhost,127.0.0.1,postgres,mariadb,mysql,redis", "no_proxy=localhost,127.0.0.1,postgres,mariadb,mysql,redis", "NODE_USE_ENV_PROXY=1",
  ];
}

/** Docker will not remove a network the egress service is still attached to. */
export async function removeNetwork(docker: Docker, network: string) {
  const found = await docker.call<{ Containers?: Record<string, unknown> }>("GET", `/networks/${network}`, undefined, [404]);
  for (const Container of Object.keys(found?.Containers ?? {})) {
    await docker.call("POST", `/networks/${network}/disconnect`, { Container, Force: true }, [403, 404]);
  }
  await docker.call("DELETE", `/networks/${network}`, undefined, [404]);
}
