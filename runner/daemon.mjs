// A Docker daemon of its own beside a sandbox, for projects that need Docker. It is privileged, which
// gives the project's code a way to this computer, so it exists only where the computer's owner
// started the runner with PLENUM_ALLOW_DOCKER=1. The server cannot create it, or name it: every
// setting is fixed here, and its name is outside the server's Docker allowlist.

export const DAEMON_IMAGE = "docker:29-dind@sha256:2e5afaf0dca61bfd7da2939d4d446772b9fdcd2f9da0d18a4613d4a454dfb30c";
/** On the sandbox's container: this checkout wants a daemon. */
export const WANTS_DOCKER = "plenum.docker";
const SANDBOX = /^\/containers\/plenum-sandbox-([0-9a-f-]{36})(\/start|\/stop)?$/i;
const WORKSPACE = /^\/volumes\/plenum-workspace-([0-9a-f-]{36})$/i;

const nameOf = (checkout) => `plenumdind_${checkout.toLowerCase()}`;

export function daemons(docker, { memoryBytes, readyMs = 90_000 }) {
  const inspect = async (path) => {
    const found = await docker("GET", `${path}/json`, undefined, [404]);
    return found.status === 200 ? found.json : undefined;
  };

  async function start(checkout, network) {
    const name = nameOf(checkout);
    if (!(await inspect(`/containers/${name}`))) {
      if (!(await inspect(`/images/${DAEMON_IMAGE}`))) await pull();
      await docker("POST", "/volumes/create", { Name: name });
      await docker("POST", `/containers/create?name=${name}`, {
        Image: DAEMON_IMAGE,
        // No TLS: only what is on this checkout's own network can reach it.
        Env: ["DOCKER_TLS_CERTDIR="],
        Cmd: ["--tls=false"],
        Healthcheck: { Test: ["CMD", "docker", "info"], Interval: 1_000_000_000, Retries: 90 },
        HostConfig: {
          Privileged: true,
          NetworkMode: network,
          Memory: memoryBytes,
          MemorySwap: memoryBytes,
          Dns: ["1.1.1.1", "8.8.8.8"],
          Mounts: [
            { Type: "volume", Source: name, Target: "/var/lib/docker" },
            // The same path as in the sandbox, so that bind mounts of the project's files work.
            { Type: "volume", Source: `plenum-workspace-${checkout}`, Target: "/workspace" },
          ],
        },
        NetworkingConfig: { EndpointsConfig: { [network]: { Aliases: ["docker"] } } },
      }, [409]);
    }
    await docker("POST", `/containers/${name}/start`, undefined, [304]);
    for (const end = Date.now() + readyMs; Date.now() < end; await new Promise((done) => setTimeout(done, 500))) {
      const found = await inspect(`/containers/${name}`);
      if (found?.State?.Health?.Status === "healthy") return;
      if (!found?.State?.Running) break;
    }
    throw new Error(`The Docker daemon for ${checkout} did not start. See: docker logs ${name}`);
  }

  // With a digest, the whole reference goes in fromImage.
  const pull = () => docker("POST", `/images/create?fromImage=${encodeURIComponent(DAEMON_IMAGE)}`);
  const remove = (checkout) => docker("DELETE", `/containers/${nameOf(checkout)}?force=true`, undefined, [404]);

  return {
    pull,
    /** Follows what the server does to a sandbox, ahead of it. */
    async follow(method, target) {
      const path = target.split("?")[0];
      const volume = method === "DELETE" && WORKSPACE.exec(path);
      if (volume) {
        await remove(volume[1]);
        return docker("DELETE", `/volumes/${nameOf(volume[1])}`, undefined, [404]);
      }
      const [, checkout, action] = SANDBOX.exec(path) ?? [];
      if (!checkout) return;
      if (method === "DELETE" && !action) return remove(checkout);
      if (method !== "POST") return;
      if (action === "/stop") return docker("POST", `/containers/${nameOf(checkout)}/stop?t=10`, undefined, [304, 404]);
      if (action !== "/start") return;
      const sandbox = await inspect(`/containers/plenum-sandbox-${checkout}`);
      if (sandbox?.Config?.Labels?.[WANTS_DOCKER] === "1") await start(checkout.toLowerCase(), sandbox.HostConfig.NetworkMode);
    },
  };
}
