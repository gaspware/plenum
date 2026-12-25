// Runs Plenum's sandboxes on this computer. It connects out to the Plenum server, so no port is
// opened here, and carries the server's Docker requests to a local copy of the Docker allowlist
// (docker-proxy/proxy.mjs): the server can do what sandboxes need and nothing else.
//
// PLENUM_URL and PLENUM_RUNNER_TOKEN come from Plenum's settings.
import { connect } from "node:net";
import { request } from "node:http";
import { hostname } from "node:os";

import { proxy } from "../docker-proxy/proxy.mjs";
import { daemons, WANTS_DOCKER } from "./daemon.mjs";

const SOCKET = process.env.DOCKER_SOCKET || "/var/run/docker.sock";
/** For containers the server creates without a network, so that the firewall covers them too. */
const GIT_NETWORK = "plenum-net-00000000-0000-0000-0000-000000000000";
const BRIDGE = "com.docker.network.bridge.name";
const BUFFERED = 4 * 1024 * 1024;
const BATCH = 1024 * 1024;
const SILENT_MS = 45_000;
const HEARTBEAT_MS = 10_000;

/** What this computer asks beyond the server's own allowlist. Returns the body to send, or null. */
export function narrow(method, target, body, allowDocker = false) {
  const url = new URL(target, "http://docker");
  // Sizes and names of everything on this computer are none of the server's business.
  if (url.pathname === "/system/df") return null;
  if (method === "GET" && url.pathname === "/containers/json") {
    let labels;
    try {
      labels = JSON.parse(url.searchParams.get("filters") ?? "{}").label;
    } catch {
      return null;
    }
    return Array.isArray(labels) && labels.some((label) => String(label).startsWith("plenum.")) ? body : null;
  }
  if (method !== "POST") return body;
  if (url.pathname === "/networks/create") return JSON.parse(body).Options?.[BRIDGE] ? body : null;
  if (url.pathname === "/containers/create") {
    const container = JSON.parse(body);
    const host = container.HostConfig;
    if (container.Labels?.[WANTS_DOCKER] && !allowDocker) return null;
    if (!(host.Memory > 0)) return null;
    if (!host.NetworkMode) {
      host.NetworkMode = GIT_NETWORK;
      // The computer's resolver is often on the local network, which the firewall blocks.
      host.Dns = ["1.1.1.1", "8.8.8.8"];
    }
    return JSON.stringify(container);
  }
  return body;
}

/** One request to this computer's Docker, past the allowlist: only the runner's own setup uses it. */
function docker(method, path, body, allow = []) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : undefined;
    const headers = payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {};
    request({ socketPath: SOCKET, method, path, headers }, async (response) => {
      const chunks = [];
      for await (const chunk of response) chunks.push(chunk);
      const text = Buffer.concat(chunks).toString();
      if (response.statusCode >= 400 && !allow.includes(response.statusCode)) {
        return reject(new Error(`Docker ${method} ${path} failed (${response.statusCode}): ${text.slice(0, 300)}`));
      }
      // A pull reports a failure inside a successful response.
      const failed = path.startsWith("/images/create") && /"error":"([^"]*)"/.exec(text);
      if (failed) return reject(new Error(failed[1]));
      const json = response.headers["content-type"]?.includes("json") && !path.startsWith("/images/create");
      resolve({ status: response.statusCode, text, json: json && text ? JSON.parse(text) : undefined });
    }).on("error", reject).end(payload);
  });
}

let applied = 0;
let applying;
/** Puts the rules in place, unless they were a moment ago: a restart of Docker drops them. */
function firewall() {
  if (Date.now() - applied < 30_000) return Promise.resolve();
  applying ??= (async () => {
    // This runner's own image has iptables and the rules.
    const self = await docker("GET", `/containers/${hostname()}/json`);
    const name = "plenum-runner-firewall";
    await docker("DELETE", `/containers/${name}?force=true`, undefined, [404]);
    await docker("POST", `/containers/create?name=${name}`, {
      Image: self.json.Image,
      User: "root",
      Entrypoint: [],
      Cmd: ["sh", "/app/runner/firewall.sh"],
      HostConfig: { NetworkMode: "host", CapDrop: ["ALL"], CapAdd: ["NET_ADMIN", "NET_RAW"] },
    });
    try {
      await docker("POST", `/containers/${name}/start`);
      const { json } = await docker("POST", `/containers/${name}/wait`);
      if (json.StatusCode !== 0) {
        const logs = await docker("GET", `/containers/${name}/logs?stderr=true&stdout=true`);
        throw new Error(`The firewall could not be set up: ${logs.text.replace(/[^\x20-\x7e\n]/g, "").slice(-500)}`);
      }
      applied = Date.now();
    } finally {
      await docker("DELETE", `/containers/${name}?force=true`, undefined, [404]);
    }
  })().finally(() => (applying = undefined));
  return applying;
}

/** Makes the server's sandbox image available under the name the server uses for it. */
export async function prepareImage({ image, version }) {
  if (!/^(ghcr\.io\/gaspware\/)?plenum-sandbox(:[\w.-]+)?$/.test(image) || !/^[\w.-]+$/.test(version)) {
    throw new Error(`The server uses its own sandbox image, ${image}, which a runner cannot provide.`);
  }
  const source = process.env.PLENUM_SANDBOX_IMAGE || `ghcr.io/gaspware/plenum-sandbox:${version}`;
  const [, from, tag = "latest"] = /^(.*?)(?::([^/:]+))?$/.exec(source);
  const has = async (name) => (await docker("GET", `/images/${name}/json`, undefined, [404])).status === 200;
  if (!(await has(source))) {
    console.log(`Downloading ${source}. This takes a while the first time.`);
    await docker("POST", `/images/create?fromImage=${encodeURIComponent(from)}&tag=${encodeURIComponent(tag)}`)
      // An image built here under the server's name will do.
      .catch(async (error) => {
        if (!(await has(image))) throw new Error(`${error.message}. Build it with: docker build -t ${image} ./sandbox`);
      });
  }
  if (source !== image && (await has(source))) {
    const [, repo, name = "latest"] = /^(.*?)(?::([^/:]+))?$/.exec(image);
    await docker("POST", `/images/${source}/tag?repo=${encodeURIComponent(repo)}&tag=${encodeURIComponent(name)}`);
  }
}

/** One connection to the server, until it drops. */
async function session(base, token, local, ready, allowDocker) {
  const abort = new AbortController();
  const authorization = `Bearer ${token}`;
  const sockets = new Map();
  let queue = [];
  let queued = 0;
  let wake = () => {};
  const send = (frame) => {
    const line = `${JSON.stringify(frame)}\n`;
    queue.push(line);
    queued += line.length;
    if (queued > BUFFERED) for (const socket of sockets.values()) socket.pause();
    wake();
  };

  const open = (s) => {
    const socket = connect({ port: local, host: "127.0.0.1", allowHalfOpen: true });
    sockets.set(s, socket);
    socket.on("data", (data) => {
      for (let at = 0; at < data.length; at += 65_536) send({ t: "data", s, d: data.subarray(at, at + 65_536).toString("base64") });
    });
    socket.on("end", () => send({ t: "end", s }));
    socket.on("error", () => socket.destroy());
    socket.on("close", () => {
      if (sockets.delete(s)) send({ t: "close", s });
    });
  };

  /** Sends what is queued, one request at a time so that it arrives in order. */
  const upload = async (id) => {
    while (!abort.signal.aborted) {
      if (!queue.length) {
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, HEARTBEAT_MS);
          wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
      }
      let body = "";
      while (queue.length && body.length < BATCH) body += queue.shift();
      queued -= body.length;
      const response = await fetch(`${base}/api/runner/send?session=${id}`, {
        method: "POST", headers: { authorization, "content-type": "application/x-ndjson" }, body,
        signal: AbortSignal.any([abort.signal, AbortSignal.timeout(60_000)]),
      });
      if (!response.ok) throw new Error(`The server refused what was sent (${response.status}).`);
      if (queued < BUFFERED / 2) for (const socket of sockets.values()) socket.resume();
    }
  };

  let silent;
  const alive = () => {
    clearTimeout(silent);
    silent = setTimeout(() => abort.abort(new Error("The server went quiet.")), SILENT_MS);
  };
  try {
    alive();
    const response = await fetch(`${base}/api/runner/stream${allowDocker ? "?docker=1" : ""}`, { headers: { authorization }, signal: abort.signal });
    if (response.status === 401) throw new Error("The server does not know this token. Was the computer removed?");
    if (!response.ok) throw new Error(`The server answered ${response.status}.`);
    const decoder = new TextDecoder();
    let pending = "";
    for await (const chunk of response.body) {
      alive();
      const lines = (pending + decoder.decode(chunk, { stream: true })).split("\n");
      pending = lines.pop();
      for (const line of lines) {
        const frame = JSON.parse(line);
        const socket = sockets.get(frame.s);
        if (frame.t === "welcome") {
          console.log("Connected.");
          ready(frame);
          upload(frame.session).catch((error) => abort.abort(error));
        } else if (frame.t === "open") open(frame.s);
        else if (frame.t === "data") socket?.write(Buffer.from(frame.d, "base64"));
        else if (frame.t === "end") socket?.end();
        else if (frame.t === "close" && socket) {
          sockets.delete(frame.s);
          socket.destroySoon();
        }
      }
    }
    throw new Error("The server closed the connection.");
  } catch (error) {
    throw abort.signal.reason ?? error;
  } finally {
    clearTimeout(silent);
    abort.abort();
    wake();
    for (const socket of sockets.values()) socket.destroy();
  }
}

async function main() {
  const url = process.env.PLENUM_URL?.replace(/\/+$/, "");
  const token = process.env.PLENUM_RUNNER_TOKEN;
  if (!url || !token) throw new Error("Set PLENUM_URL and PLENUM_RUNNER_TOKEN.");
  if (!url.startsWith("https://")) console.warn("PLENUM_URL is not https: the token and your code travel unencrypted.");

  // Without the rules nothing may run, so this fails the start.
  await firewall();
  await docker("POST", "/networks/create", {
    Name: GIT_NETWORK, Driver: "bridge", Options: { [BRIDGE]: "plnm0git" },
  }, [409]);

  const allowDocker = process.env.PLENUM_ALLOW_DOCKER === "1";
  const beside = allowDocker && daemons(docker, {
    memoryBytes: (Number(process.env.PLENUM_DOCKER_MEMORY_MB) || 4096) * 1024 * 1024,
  });
  if (beside) {
    console.warn("PLENUM_ALLOW_DOCKER=1: projects you turn Docker on for run a privileged container here.");
    beside.pull().catch((error) => console.error(error.message));
  }

  let image = Promise.resolve();
  const server = proxy({
    narrow: (method, target, body) => narrow(method, target, body, allowDocker),
    before: async (method, target) => {
      if (method === "POST" && target.startsWith("/containers/create")) await image;
      if (method === "POST" && /^\/containers\/[^/]+\/start/.test(target)) await firewall();
      if (beside) {
        // The proxy only drops the connection, so say why here.
        await beside.follow(method, target).catch((error) => {
          console.error(error.message);
          throw error;
        });
      }
    },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const ready = (welcome) => {
    image = prepareImage(welcome);
    image.catch((error) => console.error(error.message));
  };

  for (let delay = 1000; ; delay = Math.min(delay * 2, 30_000)) {
    const started = Date.now();
    await session(url, token, server.address().port, ready, allowDocker).catch((error) => console.error(error.message));
    if (Date.now() - started > 60_000) delay = 1000;
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
}

if (process.argv[1]?.endsWith("runner.mjs")) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
