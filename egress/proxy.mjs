// The only way out for containers of projects that ask before new websites. It holds no secrets:
// it passes a container's credentials and the host it wants to the app, and does what that says.
import { lookup } from "node:dns/promises";
import { createServer, request as httpRequest } from "node:http";
import { BlockList, connect, isIP } from "node:net";

const APP = process.env.EGRESS_APP_URL || "http://web:3000";
const PORTS = [80, 443];

const reserved4 = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4],
]) reserved4.addSubnet(net, bits);

/** Public IPv4 only: what sandboxes without this proxy may reach, too. */
export const isPublic = (address) => isIP(address) === 4 && !reserved4.check(address);

/** The answer for one host: an address to connect to, or the status and reason to refuse with. */
export async function admit(authorization, host, port, ask = askApp, resolve = lookup) {
  const basic = /^Basic (.+)$/i.exec(authorization ?? "")?.[1];
  const [user, password] = Buffer.from(basic ?? "", "base64").toString().split(":");
  if (!user || !password) return { status: 407, reason: "Proxy credentials needed" };
  const name = host.toLowerCase().replace(/\.$/, "");
  if (!PORTS.includes(port)) return { status: 403, reason: "Plenum: only ports 80 and 443 are reachable while it asks first." };
  if (!(await ask(user, password, name))) {
    return { status: 403, reason: `Plenum: ${name} is not allowed. The user can allow it in this project, then try again.` };
  }
  const { address } = await resolve(name, { family: 4 });
  return isPublic(address) ? { address } : { status: 403, reason: `Plenum: ${name} is a private address.` };
}

async function askApp(user, password, host) {
  const response = await fetch(`${APP}/api/egress`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ user, password, host }), signal: AbortSignal.timeout(100_000),
  });
  return response.ok && (await response.json()).allowed === true;
}

const headers = (status) => (status === 407 ? { "proxy-authenticate": 'Basic realm="plenum"' } : {});

export function proxy() {
  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url);
      if (url.protocol !== "http:") throw new Error("Not a proxy request");
      const port = Number(url.port || 80);
      const answer = await admit(request.headers["proxy-authorization"], url.hostname, port);
      if (!answer.address) return response.writeHead(answer.status, headers(answer.status)).end(answer.reason);
      const { "proxy-authorization": _, "proxy-connection": __, ...rest } = request.headers;
      const upstream = httpRequest(
        { host: answer.address, port, method: request.method, path: url.pathname + url.search, headers: { ...rest, host: url.host } },
        (incoming) => {
          response.writeHead(incoming.statusCode, incoming.headers);
          incoming.pipe(response);
        },
      );
      upstream.on("error", () => response.destroy());
      request.pipe(upstream);
    })().catch(() => response.headersSent || response.writeHead(502).end());
  });

  server.on("connect", (request, socket, head) => {
    socket.on("error", () => socket.destroy());
    const refuse = (status, reason) => {
      const extra = Object.entries(headers(status)).map(([k, v]) => `${k}: ${v}\r\n`).join("");
      socket.end(`HTTP/1.1 ${status} ${reason}\r\n${extra}content-length: 0\r\nconnection: close\r\n\r\n`);
    };
    void (async () => {
      const [, host, port] = /^([^:]+):(\d+)$/.exec(request.url) ?? [];
      if (!host) return refuse(400, "Bad request");
      const answer = await admit(request.headers["proxy-authorization"], host, Number(port));
      if (!answer.address) return refuse(answer.status, answer.reason);
      const upstream = connect(Number(port), answer.address, () => {
        socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        upstream.write(head);
        upstream.pipe(socket);
        socket.pipe(upstream);
      });
      upstream.on("error", () => socket.destroy());
      socket.on("close", () => upstream.destroy());
    })().catch(() => refuse(502, "Bad gateway"));
  });
  return server;
}

if (process.argv[1]?.endsWith("proxy.mjs")) proxy().listen(3128);
