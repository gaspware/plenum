// The only thing that holds the Docker socket. It lets the app do what sandboxes need and nothing
// else: it reads every request body, so a compromised app cannot ask for a privileged container,
// a host directory or a host namespace, or reach containers that are not Plenum's sandboxes.
import { createServer, request as httpRequest } from "node:http";

const SOCKET = process.env.DOCKER_SOCKET || "/var/run/docker.sock";
const MAX_BODY = 1024 * 1024;

/** Sandbox resources carry a UUID in their name. Compose's own containers, networks and volumes do not. */
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const OURS = new RegExp(`^plenum-(?:[a-z0-9]+-)*${UUID}(?:-[a-z0-9]+)*$`);
const ID = /^[0-9a-f]{12,64}$/;

const ours = (name) => typeof name === "string" && OURS.test(name);
const string = (value) => typeof value === "string";
const bool = (value) => typeof value === "boolean";
const number = (value) => Number.isSafeInteger(value) && value >= 0;
const strings = (value) => Array.isArray(value) && value.every(string);
const object = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const map = (check) => (value) => object(value) && Object.values(value).every(check);
const list = (check) => (value) => Array.isArray(value) && value.every(check);

/**
 * Whether every key of `value` is listed and passes. Keys are matched exactly, which matters:
 * Docker itself ignores their case, so an unlisted spelling must not get through.
 */
const shape = (rules, required = []) => (value) =>
  object(value) && required.every((key) => Object.hasOwn(value, key))
  && Object.entries(value).every(([key, v]) => Object.hasOwn(rules, key) && rules[key](v));

// Docker reads "+0" and "-0" as root too.
const notRoot = (value) => string(value) && !/^(root|[+-]?0*)(:|$)/i.test(value);

/** Plenum's tools, copied by Docker from the sandbox image and shared by projects with an image of their own. */
const TOOLS = /^plenum-tools-(lib|bin)-[0-9a-f]{12}$/;

const volumeFields = shape({
  // A volume by name. Of VolumeOptions only NoCopy: driver settings can name a host directory.
  Type: (v) => v === "volume", Source: (v) => ours(v) || (string(v) && TOOLS.test(v)),
  Target: (v) => string(v) && v.startsWith("/"), ReadOnly: bool, VolumeOptions: shape({ NoCopy: bool }),
}, ["Type", "Source", "Target"]);
// What is shared between projects, none of them may write.
const mount = (value) => volumeFields(value) && (!TOOLS.test(value.Source) || value.ReadOnly === true);

const hostConfig = shape({
  // "none" is a container without any network, which signs Android builds.
  NetworkMode: (v) => v === "none" || ours(v),
  Mounts: list(mount),
  Init: bool,
  AutoRemove: bool,
  Memory: number,
  MemorySwap: number,
  NanoCpus: number,
  PidsLimit: number,
  CapDrop: (v) => strings(v) && v.includes("ALL"),
  SecurityOpt: (v) => strings(v) && v.length === 1 && v[0] === "no-new-privileges",
  Dns: strings,
  Sysctls: shape({ "net.ipv6.conf.all.disable_ipv6": (v) => v === "1" }),
}, ["CapDrop", "SecurityOpt", "Memory", "PidsLimit"]);

const aliases = shape({ Aliases: strings });

const container = shape({
  Image: string,
  Cmd: strings,
  Entrypoint: strings,
  User: string,
  WorkingDir: string,
  Env: strings,
  Labels: map(string),
  Healthcheck: shape({ Test: (v) => strings(v) && v.length === 1 && v[0] === "NONE" }, ["Test"]),
  HostConfig: hostConfig,
  NetworkingConfig: shape({ EndpointsConfig: (v) => map(aliases)(v) && Object.keys(v).every(ours) }),
}, ["Image", "HostConfig"]);

const exec = shape({
  Cmd: strings, Env: strings, WorkingDir: string, User: notRoot, Tty: bool,
  AttachStdin: bool, AttachStdout: bool, AttachStderr: bool,
}, ["Cmd"]);

const execStart = shape({ Detach: (v) => v === false, Tty: bool });

const volume = shape({ Name: ours, Labels: map(string) }, ["Name"]);

const network = shape({
  Name: ours,
  Driver: (v) => v === "bridge",
  Internal: bool,
  Labels: map(string),
  Options: shape({ "com.docker.network.bridge.name": (v) => string(v) && /^plnm[a-z0-9]{1,11}$/.test(v) }),
}, ["Name"]);

const connect = shape({ Container: string, EndpointConfig: aliases }, ["Container"]);
const disconnect = shape({ Container: string, Force: bool }, ["Container"]);

/** A request's query, when it has nothing but the listed parameters, each once. */
const query = (url, rules, required = []) => {
  const names = [...url.searchParams.keys()];
  return new Set(names).size === names.length && required.every((n) => url.searchParams.has(n))
    && names.every((n) => Object.hasOwn(rules, n) && rules[n](url.searchParams.get(n)));
};
const flag = (value) => ["true", "false", "1", "0"].includes(value);
const digits = (value) => /^\d{1,4}$/.test(value);

/**
 * What a request may be: [method, path, rules]. `body` checks the JSON body; without it there must be
 * none. `member` is for connecting a container to a network, which also asks Docker what it is.
 */
const ROUTES = [
  ["GET", /^\/_ping$/, {}],
  ["GET", /^\/system\/df$/, {}],
  ["GET", /^\/containers\/json$/, { query: { all: flag, filters: string } }],
  ["GET", /^\/containers\/([^/]+)\/json$/, { name: true }],
  ["GET", /^\/networks\/([^/]+)$/, { name: true }],
  ["GET", /^\/exec\/([0-9a-f]{64})\/json$/, {}],
  // Image references have slashes: registry/name:tag or @sha256:….
  ["GET", /^\/images\/[a-zA-Z0-9_.\-/:@]+\/json$/, {}],
  // Pull only. `fromSrc`, which imports from any address, is not listed.
  ["POST", /^\/images\/create$/, { query: { fromImage: string, tag: string, platform: string }, required: ["fromImage"] }],
  // Only Plenum's own images that have no tag and that no container uses.
  ["POST", /^\/images\/prune$/, { query: { filters: (v) => v === '{"dangling":["true"],"label":["plenum.image=1"]}' }, required: ["filters"] }],
  ["POST", /^\/volumes\/create$/, { body: volume }],
  ["POST", /^\/networks\/create$/, { body: network }],
  ["POST", /^\/containers\/create$/, { query: { name: ours }, required: ["name"], body: container }],
  ["POST", /^\/containers\/([^/]+)\/start$/, { name: true }],
  ["POST", /^\/containers\/([^/]+)\/stop$/, { name: true, query: { t: digits } }],
  ["POST", /^\/containers\/([^/]+)\/exec$/, { name: true, body: exec }],
  // Exec ids are random, and one can only be made above, in a sandbox.
  ["POST", /^\/exec\/([0-9a-f]{64})\/start$/, { body: execStart }],
  ["POST", /^\/exec\/([0-9a-f]{64})\/resize$/, { query: { h: digits, w: digits } }],
  ["POST", /^\/networks\/([^/]+)\/connect$/, { name: true, body: connect, member: true }],
  ["POST", /^\/networks\/([^/]+)\/disconnect$/, { name: true, body: disconnect, member: true }],
  ["DELETE", /^\/containers\/([^/]+)$/, { name: true, query: { force: flag } }],
  ["DELETE", /^\/networks\/([^/]+)$/, { name: true }],
  ["DELETE", /^\/volumes\/([^/]+)$/, { name: true }],
];

/** Sandboxes and the egress service are the only containers that go on a sandbox network. */
async function isMember(reference) {
  if (ours(reference)) return true;
  if (!ID.test(reference)) return false;
  const found = await new Promise((resolve, reject) => {
    httpRequest({ socketPath: SOCKET, path: `/containers/${reference}/json` }, async (response) => {
      resolve(response.statusCode === 200 ? JSON.parse(await read(response)) : null);
    }).on("error", reject).end();
  });
  return Boolean(found) && (found.Config?.Labels?.["plenum.egress"] === "1" || ours(found.Name?.slice(1)));
}

/** The body to send on, rebuilt from what was checked, or null when the request is not allowed. */
export async function admit(method, target, text, member = isMember) {
  // Nothing is decoded or normalised here that Docker might read differently.
  if (!target.startsWith("/") || /%|\.\./.test(target.split("?")[0])) return null;
  const url = new URL(target, "http://docker");
  if (url.pathname !== target.split("?")[0]) return null;
  for (const [verb, pattern, rules] of ROUTES) {
    const match = verb === method && pattern.exec(url.pathname);
    if (!match) continue;
    if (rules.name && !ours(match[1])) return null;
    if (!query(url, rules.query ?? {}, rules.required)) return null;
    if (!rules.body) return text ? null : "";
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return null;
    }
    if (!rules.body(body)) return null;
    if (rules.member && !(await member(body.Container))) return null;
    return JSON.stringify(body);
  }
  return null;
}

async function read(stream) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error("Too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString();
}

/** Only what Docker needs to read the request. */
const forwarded = (body, upgrade) => ({
  ...(body ? { "content-type": "application/json", "content-length": Buffer.byteLength(body) } : {}),
  ...(upgrade ? { connection: "Upgrade", upgrade: "tcp" } : {}),
});

const REFUSED = JSON.stringify({ message: "Plenum's Docker proxy does not allow this request." });
const refuse = (request) => console.warn(`Refused: ${request.method} ${request.url.split("?")[0]}`);

/** Reads the body of an upgrade request, which Node leaves on the socket. Returns it and what followed. */
function upgradeBody(socket, head, length) {
  return new Promise((resolve, reject) => {
    let data = head;
    const take = () => {
      if (data.length < length) return false;
      socket.off("data", more);
      socket.pause();
      resolve([data.subarray(0, length).toString(), data.subarray(length)]);
      return true;
    };
    const more = (chunk) => {
      data = Buffer.concat([data, chunk]);
      take();
    };
    if (length > MAX_BODY) return reject(new Error("Too large"));
    if (take()) return;
    socket.on("data", more);
    socket.once("close", () => reject(new Error("Closed")));
  });
}

/**
 * `narrow(method, target, body)` may change or refuse (null) a request that passed, and `before`
 * runs ahead of it: runner/runner.mjs asks more of a server it does not fully trust.
 */
export function proxy({ narrow = (_method, _target, body) => body, before = async () => {} } = {}) {
  const check = async (method, target, text) => {
    const body = await admit(method, target, text);
    const narrowed = body === null ? null : narrow(method, target, body);
    if (narrowed !== null) await before(method, target);
    return narrowed;
  };
  const server = createServer((request, response) => {
    void (async () => {
      const body = await check(request.method, request.url, await read(request));
      if (body === null) {
        refuse(request);
        return response.writeHead(403, { "content-type": "application/json" }).end(REFUSED);
      }
      const upstream = httpRequest(
        { socketPath: SOCKET, method: request.method, path: request.url, headers: forwarded(body) },
        (incoming) => {
          response.writeHead(incoming.statusCode, incoming.headers);
          incoming.pipe(response);
        },
      );
      upstream.on("error", () => response.destroy());
      response.on("close", () => upstream.destroy());
      upstream.end(body);
    })().catch(() => response.destroy());
  });

  // A command with input: after the request, the connection is a raw stream both ways.
  server.on("upgrade", (request, socket, head) => {
    socket.on("error", () => socket.destroy());
    void (async () => {
      const [text, rest] = await upgradeBody(socket, head, Number(request.headers["content-length"] ?? 0));
      const start = request.method === "POST" && /^\/exec\/[0-9a-f]{64}\/start$/.test(request.url);
      const body = start ? await check(request.method, request.url, text) : null;
      if (body === null) {
        refuse(request);
        return socket.end(`HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\nContent-Length: ${REFUSED.length}\r\nConnection: close\r\n\r\n${REFUSED}`);
      }
      const upstream = httpRequest({ socketPath: SOCKET, method: "POST", path: request.url, headers: forwarded(body, true) });
      upstream.on("upgrade", (_response, docker, early) => {
        socket.write("HTTP/1.1 101 UPGRADED\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n");
        if (early.length) socket.write(early);
        if (rest.length) docker.write(rest);
        docker.on("error", () => socket.destroy());
        socket.on("close", () => docker.destroy());
        docker.pipe(socket);
        socket.pipe(docker);
      });
      upstream.on("response", () => socket.destroy());
      upstream.on("error", () => socket.destroy());
      upstream.end(body);
    })().catch(() => socket.destroy());
  });

  // A command may stream for as long as it runs.
  server.requestTimeout = 0;
  return server;
}

if (process.argv[1]?.endsWith("proxy.mjs")) proxy().listen(2375);
