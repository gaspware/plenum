import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { sandboxConfig } from "@/sandbox/config";
import { Docker } from "@/sandbox/docker";
import { hostConfig, sandboxNames, volumeMount } from "@/sandbox";

const names = sandboxNames("11111111-2222-3333-4444-555555555555");
const create = `/containers/create?name=${names.container}`;
const config = () => ({
  Image: "plenum-sandbox:latest", Cmd: ["sleep", "infinity"], User: "node", WorkingDir: "/workspace",
  HostConfig: hostConfig(names.network, [volumeMount(names.volume, "/workspace")], 1024, 1e9),
});

let admit: (method: string, target: string, text: string, member?: (ref: string) => Promise<boolean>) => Promise<string | null>;
let daemon: Server;
let server: Server;

beforeAll(async () => {
  // A stand-in for Docker: it echoes what it is sent once the connection is upgraded.
  process.env.DOCKER_SOCKET = join(mkdtempSync(join(tmpdir(), "docker-")), "docker.sock");
  daemon = createServer((_request, response) => response.writeHead(204).end());
  daemon.on("upgrade", (_request, socket, head) => {
    socket.write("HTTP/1.1 101 UPGRADED\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n");
    let body = head.toString();
    socket.on("data", (chunk) => {
      body += chunk;
      if (body.includes("hello")) socket.end(body.slice(body.indexOf("hello")));
    });
  });
  await new Promise<void>((done) => daemon.listen(process.env.DOCKER_SOCKET, done));
  const loaded = await import("./proxy.mjs");
  admit = loaded.admit;
  server = loaded.proxy();
  await new Promise<void>((done) => server.listen(0, done));
});

afterAll(() => {
  server.close();
  daemon.close();
});

const allowed = async (method: string, path: string, body?: object) =>
  (await admit(method, path, body ? JSON.stringify(body) : "")) !== null;

describe("docker proxy", () => {
  it("passes what sandboxes ask for", async () => {
    expect(await allowed("POST", create, config())).toBe(true);
    expect(await allowed("POST", "/volumes/create", { Name: names.volume, Labels: { a: "b" } })).toBe(true);
    expect(await allowed("DELETE", `/containers/${names.container}?force=true`)).toBe(true);
    expect(await allowed("POST", "/images/create?fromImage=postgres&tag=17")).toBe(true);
    const dangling = encodeURIComponent(JSON.stringify({ dangling: ["true"], label: ["plenum.image=1"] }));
    expect(await allowed("POST", `/images/prune?filters=${dangling}`)).toBe(true);
    expect(sandboxConfig({}).dockerHost).toBe("tcp://socket-proxy:2375");
  });

  it("refuses anything that reaches the host or the app's own containers", async () => {
    const withHost = (extra: object) => ({ ...config(), HostConfig: { ...config().HostConfig, ...extra } });
    for (const body of [
      withHost({ Privileged: true }),
      withHost({ privileged: true }),
      withHost({ Binds: ["/:/host"] }),
      withHost({ CapAdd: ["SYS_ADMIN"] }),
      withHost({ PidMode: "host" }),
      withHost({ NetworkMode: "host" }),
      withHost({ NetworkMode: "None" }),
      withHost({ CapDrop: [] }),
      withHost({ Mounts: [{ Type: "bind", Source: "/", Target: "/host" }] }),
      withHost({ Mounts: [volumeMount("plenum_postgres-data", "/db")] }),
    ]) expect(await allowed("POST", create, body)).toBe(false);
    expect(await allowed("POST", "/volumes/create", { Name: names.volume, DriverOpts: { o: "bind", device: "/" } })).toBe(false);
    expect(await allowed("POST", "/containers/plenum-web-1/exec", { Cmd: ["sh"] })).toBe(false);
    for (const User of ["root", "0", "0:0", "+0", "-0"]) expect(await allowed("POST", `/containers/${names.container}/exec`, { Cmd: ["sh"], User })).toBe(false);
    expect(await allowed("POST", `/containers/${names.container}/exec`, { Cmd: ["sh"], Privileged: true })).toBe(false);
    expect(await allowed("GET", "/containers/plenum-postgres-1/json")).toBe(false);
    expect(await allowed("GET", `/containers/${names.container}/../plenum-web-1/json`)).toBe(false);
    expect(await allowed("POST", "/images/create?fromSrc=http://example.com/a.tar")).toBe(false);
    expect(await allowed("POST", "/build")).toBe(false);
    expect(await allowed("POST", "/images/prune")).toBe(false);
    expect(await allowed("POST", `/images/prune?filters=${encodeURIComponent('{"dangling":["true"]}')}`)).toBe(false);
    const connect = JSON.stringify({ Container: "a".repeat(64) });
    expect(await admit("POST", `/networks/${names.network}/connect`, connect, async () => false)).toBeNull();
  });

  it("carries a command's input and output over an upgraded connection", async () => {
    const port = (server.address() as AddressInfo).port;
    const id = "a".repeat(64);
    const output = await new Promise<string>((resolve, reject) => {
      const payload = JSON.stringify({ Detach: false, Tty: false });
      const req = request({
        port, method: "POST", path: `/exec/${id}/start`,
        headers: { "content-length": payload.length, connection: "Upgrade", upgrade: "tcp" },
      });
      req.on("upgrade", (_response, socket) => {
        let text = "";
        socket.on("data", (chunk) => (text += chunk));
        socket.on("end", () => resolve(text));
        socket.write("hello");
      });
      req.on("error", reject).end(payload);
    });
    expect(output).toBe("hello");
    await expect(new Docker(`tcp://127.0.0.1:${port}`).call("GET", "/info")).rejects.toThrow("does not allow");
  });
});

describe("a project's own image and services", () => {
  const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
  const tools = { Type: "volume", Source: "plenum-tools-lib-0123456789ab", Target: "/usr/local/lib/plenum", ReadOnly: true };
  const create = (mount: object) => admit("POST", `/containers/create?name=plenum-sandbox-${id}`, JSON.stringify({
    Image: "golang:1", HostConfig: { CapDrop: ["ALL"], SecurityOpt: ["no-new-privileges"], Memory: 1, PidsLimit: 1, Mounts: [mount] },
  }));

  it("mounts shared tools only read-only, and takes no volume driver settings", async () => {
    expect(await create(tools)).not.toBeNull();
    expect(await create({ ...tools, ReadOnly: false })).toBeNull();
    const workspace = { Type: "volume", Source: `plenum-workspace-${id}`, Target: "/workspace" };
    expect(await create({ ...workspace, VolumeOptions: { NoCopy: true } })).not.toBeNull();
    expect(await create({ ...workspace, VolumeOptions: { DriverConfig: { Name: "local" } } })).toBeNull();
  });
});
