/** The preview origin: a small reverse proxy from the browser into a project's sandbox. */
import { Agent, createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { Transform, type Duplex } from "node:stream";

import { getDb } from "@/db";
import { mayTry } from "@/lib/auth/rate-limit";
import { hashToken } from "@/lib/secret-token";
import { Sandboxes } from "@/sandbox";

import { BRIDGE_PATH, bridgeScript } from "./bridge";
import { PREVIEW_PORT, previewConfig } from "./config";
import { PHONE_PARAM, pairings } from "./phone";
import { cookieName, downstreamHeaders, injectScript, readCookie, upstreamHeaders } from "./headers";
import { checkTestPassword, findTestLink, testTarget } from "./test-links";
import { grantedProject, openGrant, openTest, readTicket, safePath, sealGrant, sealTest, type Grant } from "./ticket";

type Target = { projectId: string; port: number };
export type Deps = {
  config: () => ReturnType<typeof previewConfig>;
  /** The checkout and port this cookie may reach, or null. */
  resolve: (cookie: string) => Promise<Target | null>;
  connect: (projectId: string, port: number) => Promise<Duplex>;
  /** The same for a paired phone. */
  resolvePhone?: (grant: Grant) => Promise<Target | null>;
  /** Test links: whether the token names a live one, its password, and what it shows. */
  tests?: {
    find: (token: string) => Promise<{ id: string } | null>;
    check: (token: string, password: string) => Promise<{ id: string; workspace: string } | null>;
    resolve: (id: string) => Promise<Target | null>;
  };
  /** How often an open connection of a test visitor is checked again. */
  recheckMs?: number;
};

const TEST_PATH = "/__plenum/test/";
const MAX_FORM = 2000;

const CACHE_MS = 3000;

/** One asset-heavy page makes hundreds of requests; this checks the database for a few of them. */
function cached<T>(load: (key: string) => Promise<T>) {
  const entries = new Map<string, { at: number; value: Promise<T> }>();
  return (key: string) => {
    const now = Date.now();
    const hit = entries.get(key);
    if (hit && now - hit.at < CACHE_MS) return hit.value;
    for (const [k, v] of entries) if (now - v.at >= CACHE_MS) entries.delete(k);
    const value = load(key);
    entries.set(key, { at: now, value });
    value.catch(() => entries.delete(key));
    return value;
  };
}

const target = async (grant: Grant) => {
  const project = await grantedProject(getDb(), grant);
  return project?.previewPort ? { projectId: project.workspace, port: project.previewPort } : null;
};
const byGrant = cached((grant) => target(JSON.parse(grant)));

const defaults: Deps = {
  config: previewConfig,
  resolve: cached(async (cookie) => {
    const grant = openGrant(cookie);
    return grant && target(grant);
  }),
  resolvePhone: (grant) => byGrant(JSON.stringify(grant)),
  connect: (projectId, port) => new Sandboxes().tunnel(projectId, port),
  tests: {
    find: (token) => findTestLink(getDb(), token),
    check: (token, password) => checkTestPassword(getDb(), token, password),
    resolve: cached((id) => testTarget(getDb(), id)),
  },
};

/** Kept-alive tunnels, so that each request does not start a process in the sandbox. */
function agents(connect: Deps["connect"]) {
  const pool = new Map<string, Agent>();
  return ({ projectId, port }: Target) => {
    const key = `${projectId}:${port}`;
    let agent = pool.get(key);
    if (!agent) {
      agent = new Agent({ keepAlive: true, maxSockets: 8, maxFreeSockets: 4, timeout: 30_000 });
      agent.createConnection = (_options, callback) => {
        connect(projectId, port).then(
          // The agent expects a socket; these do nothing on a tunnel.
          (stream) => callback!(null, Object.assign(stream, {
            setKeepAlive: () => {}, setNoDelay: () => {}, setTimeout: () => {}, ref: () => {}, unref: () => {},
          })),
          (error) => callback!(error, undefined as never),
        );
        return undefined;
      };
      pool.set(key, agent);
    }
    return agent;
  };
}

const page = (res: ServerResponse, status: number, title: string, text: string, refresh = false) => {
  res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">` +
    (refresh ? `<meta http-equiv="refresh" content="3">` : "") +
    `<title>${title}</title><style>:root{color-scheme:light dark}body{font:15px system-ui;display:grid;place-content:center;` +
    `min-height:90vh;text-align:center;padding:1rem}h1{font-size:1.1rem}p{opacity:.7}</style><h1>${title}</h1><p>${text}</p>`);
};

export function createPreviewServer(deps: Deps = defaults) {
  const agentFor = agents(deps.connect);

  async function open(req: IncomingMessage, res: ServerResponse, url: URL, secure: boolean) {
    const ticket = readTicket(url.searchParams.get("ticket") ?? "");
    if (!ticket) return page(res, 403, "This link expired", "Open the preview from Plenum again.");
    enter(req, res, secure, sealGrant(ticket), ticket.workspace ?? ticket.projectId, safePath(ticket.path));
  }

  /** Gives the browser its preview cookie, clearing what another project's app left behind. */
  function enter(req: IncomingMessage, res: ServerResponse, secure: boolean, sealed: string, shown: string, location: string) {
    const name = cookieName(secure);
    const attributes = `; Path=/; HttpOnly; ${secure ? "Secure; SameSite=None; Partitioned" : "SameSite=Lax"}`;
    const previous = readCookie(req.headers.cookie, `${name}_project`);
    const headers: Record<string, string | string[]> = {
      location,
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
    };
    const cookies = [
      `${name}=${sealed}${attributes}`,
      `${name}_project=${shown}${attributes}; Max-Age=31536000`,
    ];
    if (previous && previous !== shown) {
      // Another project's app ran on this origin. Never "cookies": that clears the parent domain's too.
      headers["clear-site-data"] = '"cache", "storage"';
      for (const part of req.headers.cookie?.split(";") ?? []) {
        const other = part.split("=")[0].trim();
        if (other && !other.startsWith(name)) cookies.push(`${other}=; Path=/; Max-Age=0${secure ? "; Secure" : ""}`);
      }
    }
    res.writeHead(303, { ...headers, "set-cookie": cookies }).end();
  }

  const paired = pairings();

  const passwordPage = (res: ServerResponse, status: number, problem = "") => {
    res.writeHead(status, {
      "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "same-origin",
      "x-frame-options": "DENY",
    });
    res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Test link</title>` +
      `<style>:root{color-scheme:light dark}body{font:15px system-ui;display:grid;place-content:center;min-height:90vh;` +
      `text-align:center;padding:1rem}h1{font-size:1.1rem}input,button{font:inherit;padding:.5rem}</style>` +
      `<h1>Enter the password to try this app</h1><p role="alert">${problem}</p>` +
      `<form method="post"><input type="password" name="password" aria-label="Password" required autofocus> <button>Open</button></form>`);
  };

  async function testLink(req: IncomingMessage, res: ServerResponse, token: string, config: { origin: string; secure: boolean }) {
    const gone = () => page(res, 404, "This link no longer works", "Ask for a new one.");
    if (!deps.tests || !(await deps.tests.find(token))) return gone();
    if (req.method !== "POST") return passwordPage(res, 200);
    if (req.headers.origin && req.headers.origin !== config.origin && req.headers.origin !== "null") return res.writeHead(403).end();
    let body = "";
    for await (const chunk of req) {
      body += chunk;
      if (body.length > MAX_FORM) return res.writeHead(413).end();
    }
    if (!mayTry(`test-link:${hashToken(token)}`)) return passwordPage(res, 429, "Too many tries. Wait 15 minutes.");
    const link = await deps.tests.check(token, new URLSearchParams(body).get("password") ?? "");
    if (!link) return passwordPage(res, 403, "That password is not right.");
    enter(req, res, config.secure, sealTest(link.id), link.workspace, "/");
  }

  /** A test link ends on time or when revoked, also for what is already streaming. */
  function watch(cookie: string | false | null, close: () => void) {
    const id = cookie && openTest(cookie);
    if (!id) return () => {};
    const timer = setInterval(() => {
      deps.tests!.resolve(id).then((found) => found || close(), close);
    }, deps.recheckMs ?? 10_000);
    return () => clearInterval(timer);
  }

  async function authorize(req: IncomingMessage, secure: boolean, origin: string) {
    const cookie = readCookie(req.headers.cookie, cookieName(secure));
    if (cookie) {
      const test = openTest(cookie);
      return test ? (deps.tests?.resolve(test) ?? null) : deps.resolve(cookie);
    }
    const grant = deps.resolvePhone && paired(req, origin);
    return grant ? deps.resolvePhone!(grant) : null;
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const config = deps.config();
    if ("problem" in config) return page(res, 503, "Preview is not set up", "Open the Preview tab in Plenum.");
    const url = new URL(req.url ?? "/", "http://preview");
    if (url.pathname === "/__plenum/open") return open(req, res, url, config.secure);
    if (url.pathname === BRIDGE_PATH) {
      res.writeHead(200, { "content-type": "text/javascript", "cache-control": "no-store" });
      return res.end(bridgeScript(config.appOrigin));
    }
    if (url.pathname.startsWith(TEST_PATH)) return testLink(req, res, url.pathname.slice(TEST_PATH.length), config);
    // A service worker would outlive the project that installed it and see the next one's pages.
    if (req.headers["service-worker"]) return res.writeHead(403).end();
    const target = await authorize(req, config.secure, config.origin);
    // The app never sees the phone's key.
    if (url.searchParams.has(PHONE_PARAM)) {
      url.searchParams.delete(PHONE_PARAM);
      req.url = url.pathname + url.search;
    }
    if (!target) return page(res, 403, "Sign in through Plenum", "Open this preview from its project in Plenum.");

    res.on("close", watch(readCookie(req.headers.cookie, cookieName(config.secure)), () => res.destroy()));
    forward(req, res, target, config, true);
  }

  function forward(
    req: IncomingMessage, res: ServerResponse, target: Target,
    config: { origin: string; appOrigin: string }, retry: boolean,
  ) {
    const upstream = httpRequest({
      agent: agentFor(target),
      method: req.method,
      path: req.url,
      headers: upstreamHeaders(req.headers, target.port, config.origin),
      setHost: false,
    });
    upstream.on("response", (response) => {
      const headers = downstreamHeaders(response.headers, target.port, config.appOrigin);
      const html = response.headers["content-type"]?.startsWith("text/html") && !response.headers["content-encoding"]
        && req.method !== "HEAD" && response.statusCode !== 206;
      if (!html) {
        res.writeHead(response.statusCode ?? 502, headers);
        response.pipe(res);
        return;
      }
      delete headers["content-length"];
      delete headers.etag;
      let injected = false;
      const inject = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          if (injected) return done(null, chunk);
          injected = true;
          // latin1 keeps every byte as it is; only ASCII is added.
          done(null, Buffer.from(injectScript(chunk.toString("latin1"), BRIDGE_PATH), "latin1"));
        },
      });
      res.writeHead(response.statusCode ?? 502, headers);
      response.pipe(inject).pipe(res);
    });
    upstream.on("error", () => {
      if (res.headersSent) return res.destroy();
      // A kept tunnel can have closed since its last use, for example when the app restarted.
      const bodyless = req.method === "GET" || req.method === "HEAD";
      if (retry && bodyless && upstream.reusedSocket && !res.destroyed) return forward(req, res, target, config, true);
      page(res, 502, "Waiting for the app", `Nothing answers on port ${target.port} yet. This page retries by itself.`, true);
    });
    res.on("close", () => {
      if (!res.writableFinished) upstream.destroy();
    });
    // A body can be read only once, so only requests without one are retried.
    if (req.method === "GET" || req.method === "HEAD") upstream.end();
    else req.pipe(upstream);
  }

  /** WebSockets, which hot reload uses: authorised once, then the bytes pass both ways. */
  async function upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    const config = deps.config();
    // Browsers send Origin on every WebSocket; another site's page must not use the cookie.
    const foreign = "problem" in config || (req.headers.origin !== undefined && req.headers.origin !== config.origin);
    // A browser's cookie needs its Origin; a paired phone has no cookie.
    const cookie = !("problem" in config) && readCookie(req.headers.cookie, cookieName(config.secure));
    const target = "problem" in config || foreign || (cookie && !req.headers.origin)
      ? null : await authorize(req, config.secure, config.origin);
    if ("problem" in config || !target) return socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    const tunnel = await deps.connect(target.projectId, target.port);
    const headers = upstreamHeaders(req.headers, target.port, config.origin);
    const lines = Object.entries(headers).flatMap(([name, value]) => [value ?? []].flat().map((v) => `${name}: ${v}`));
    tunnel.write(`${req.method} ${req.url} HTTP/1.1\r\n${lines.join("\r\n")}\r\n\r\n`);
    if (head.length) tunnel.write(head);
    socket.pipe(tunnel).pipe(socket);
    socket.on("error", () => tunnel.destroy());
    socket.on("close", () => tunnel.destroy());
    socket.on("close", watch(cookie, () => socket.destroy()));
    tunnel.on("error", () => socket.destroy());
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((error) => {
      console.error("Preview:", error instanceof Error ? error.message : error);
      if (res.headersSent) res.destroy();
      else page(res, 502, "The preview is not available", "The server log says why.");
    });
  });
  server.on("upgrade", (req, socket, head) => {
    socket.on("error", () => {});
    upgrade(req, socket, head).catch(() => socket.destroy());
  });
  return server;
}

const started = globalThis as { plenumPreview?: boolean };

export function startPreviewServer() {
  if (started.plenumPreview || "problem" in previewConfig()) return;
  started.plenumPreview = true;
  createPreviewServer()
    .on("error", (error) => console.error("Preview server:", error.message))
    .listen(PREVIEW_PORT);
}
