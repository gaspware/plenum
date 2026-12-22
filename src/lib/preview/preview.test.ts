import { createServer, request, type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { previewConfig } from "./config";
import { downstreamHeaders, injectScript, upstreamHeaders } from "./headers";
import { parseStatus } from "./process";
import { createPreviewServer } from "./server";
import { createTicket, openGrant, readTicket, safePath } from "./ticket";

vi.stubEnv("APP_ENCRYPTION_KEY", "k".repeat(32));

const projectId = "0f8fad5b-d9cb-469f-a165-70867728950e";

describe("preview rules", () => {
  it("requires a hostname other than Plenum's", () => {
    const APP_URL = "https://plenum.test";
    expect(previewConfig({ APP_URL })).toHaveProperty("problem");
    expect(previewConfig({ APP_URL, PREVIEW_URL: "https://plenum.test:3001" })).toHaveProperty("problem");
    expect(previewConfig({ APP_URL, PREVIEW_URL: "https://preview.plenum.test/x" })).toMatchObject({ origin: "https://preview.plenum.test" });
  });

  it("expires tickets and keeps them apart from cookies", () => {
    const ticket = createTicket({ session: "s", projectId }, "/a", 0);
    expect(readTicket(ticket, 1000)).toMatchObject({ projectId, path: "/a" });
    expect(readTicket(ticket, 61_000)).toBeNull();
    expect(openGrant(ticket)).toBeNull();
  });

  it("only redirects within the preview", () => {
    expect(safePath("/a?b=1")).toBe("/a?b=1");
    for (const path of ["//evil.test", "/\\evil.test", "https://evil.test", "/a\r\nx", null]) expect(safePath(path)).toBe("/");
  });

  it("hides its cookie from the app and keeps the app's cookies on its own host", () => {
    const sent = upstreamHeaders({ cookie: "__Host-plenum_preview=x; a=1; __Host-plenum_preview_project=y", origin: "https://p.test" }, 3000, "https://p.test");
    expect(sent).toMatchObject({ cookie: "a=1", origin: "http://localhost:3000", host: "localhost:3000" });
    const back = downstreamHeaders({
      "set-cookie": ["a=1; Domain=test; Path=/", "__Host-plenum_preview=stolen"],
      "x-frame-options": "DENY",
      "content-security-policy": "default-src 'self'; frame-ancestors 'none'",
      location: "http://localhost:3000/next",
    }, 3000, "https://plenum.test");
    expect(back).toMatchObject({ "set-cookie": ["a=1; Path=/"], location: "/next" });
    expect(back["x-frame-options"]).toBeUndefined();
    expect(back["content-security-policy"]).toEqual(["default-src 'self'", "frame-ancestors https://plenum.test"]);
  });

  it("injects into the head and reads the process status", () => {
    expect(injectScript("<!doctype html><head><title>a</title>", "/b.js")).toBe('<!doctype html><head><script src="/b.js"></script><title>a</title>');
    expect(parseStatus("running\nclosed\nlog")).toEqual({ state: "starting", log: "log" });
    expect(parseStatus("running\nopen\n").state).toBe("running");
    expect(parseStatus("exited\nclosed\n").state).toBe("exited");
  });
});

describe("preview server", () => {
  let app: Server;
  let preview: Server;
  let port: number;
  const tunnels: number[] = [];

  beforeAll(async () => {
    app = createServer((req, res) => {
      res.writeHead(200, { "content-type": "text/html" }).end(`<head></head><p>${req.headers.cookie ?? "no cookie"}</p>`);
    });
    app.on("upgrade", (req, socket) => socket.end(`HTTP/1.1 101 Switching Protocols\r\n\r\nfrom ${req.headers.origin}`));
    await new Promise<void>((done) => app.listen(0, "127.0.0.1", done));
    const appPort = (app.address() as AddressInfo).port;
    preview = createPreviewServer({
      config: () => ({ origin: "http://preview.test", appOrigin: "http://plenum.test", secure: false }),
      resolve: async (cookie) => (openGrant(cookie)?.session === "s" ? { projectId, port: appPort } : null),
      connect: async () => {
        tunnels.push(1);
        return connect(appPort, "127.0.0.1");
      },
    });
    await new Promise<void>((done) => preview.listen(0, "127.0.0.1", done));
    port = (preview.address() as AddressInfo).port;
  });

  afterAll(() => {
    preview.closeAllConnections();
    preview.close();
    app.closeAllConnections();
    app.close();
  });

  const get = (path: string, headers: Record<string, string> = {}) =>
    new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }>((resolve, reject) => {
      request({ port, path, headers }, async (res) => {
        let body = "";
        for await (const chunk of res) body += chunk;
        resolve({ status: res.statusCode!, headers: res.headers, body });
      }).on("error", reject).end();
    });

  const signIn = async (project = projectId, cookie = "") => {
    const ticket = createTicket({ session: "s", projectId: project }, "/page");
    return get(`/__plenum/open?ticket=${ticket}`, cookie ? { cookie } : {});
  };

  it("refuses without a ticket or cookie, and service workers", async () => {
    expect((await get("/")).status).toBe(403);
    expect((await get("/__plenum/open?ticket=nonsense")).status).toBe(403);
    expect((await get("/sw.js", { "service-worker": "script" })).status).toBe(403);
    expect(tunnels).toHaveLength(0);
  });

  it("trades a ticket for a cookie and proxies with it, reusing the tunnel", async () => {
    const opened = await signIn();
    expect(opened.status).toBe(303);
    expect(opened.headers.location).toBe("/page");
    const cookie = (opened.headers["set-cookie"] as string[]).map((c) => c.split(";")[0]).join("; ");
    const first = await get("/", { cookie });
    expect(first.body).toBe('<head><script src="/__plenum/bridge.js"></script></head><p>no cookie</p>');
    await get("/", { cookie });
    expect(tunnels).toHaveLength(1);
  });

  it("clears the last project's storage when another is opened", async () => {
    const other = "11111111-1111-4111-8111-111111111111";
    const switched = await signIn(other, `plenum_preview_project=${projectId}; app=1`);
    expect(switched.headers["clear-site-data"]).toBe('"cache", "storage"');
    expect(switched.headers["set-cookie"]).toContain("app=; Path=/; Max-Age=0");
    expect((await signIn(other, `plenum_preview_project=${other}`)).headers["clear-site-data"]).toBeUndefined();
  });

  it("passes WebSockets through, only from its own origin", async () => {
    const cookie = ((await signIn()).headers["set-cookie"] as string[])[0].split(";")[0];
    const upgrade = (origin: string) => new Promise<string>((resolve) => {
      const socket = connect(port, "127.0.0.1", () => {
        socket.write(`GET /hmr HTTP/1.1\r\nHost: preview.test\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nOrigin: ${origin}\r\nCookie: ${cookie}\r\n\r\n`);
      });
      let text = "";
      socket.on("data", (chunk) => (text += chunk));
      socket.on("close", () => resolve(text));
    });
    expect(await upgrade("http://evil.test")).toContain("403");
    expect(await upgrade("http://preview.test")).toMatch(/101[\s\S]*from http:\/\/localhost:/);
  });
});
