/** The whole path without Docker: server socket, tunnel, the runner's allowlist, and back. */
import { createServer, request } from "node:http";
import { connect as dial, type AddressInfo } from "node:net";
import { afterAll, describe, expect, it } from "vitest";

import { admit } from "../../../docker-proxy/proxy.mjs";
import { daemons } from "../../../runner/daemon.mjs";
import { narrow } from "../../../runner/runner.mjs";
import { connect, dockerHostOf, type Frame } from "./hub";

describe("narrow", () => {
  const list = (filters?: object) => `/containers/json${filters ? `?filters=${encodeURIComponent(JSON.stringify(filters))}` : ""}`;

  it("keeps the server from seeing what is not Plenum's", () => {
    expect(narrow("GET", "/system/df", "")).toBeNull();
    expect(narrow("GET", list(), "")).toBeNull();
    expect(narrow("GET", list({ label: ["com.example"] }), "")).toBeNull();
    expect(narrow("GET", list({ label: ["plenum.project"] }), "")).toBe("");
  });

  it("puts every container and network under the firewall", () => {
    expect(narrow("POST", "/networks/create", JSON.stringify({ Name: "x" }))).toBeNull();
    const git = JSON.parse(narrow("POST", "/containers/create?name=x", JSON.stringify({ HostConfig: { Memory: 1 } }))!);
    expect(git.HostConfig.NetworkMode).toMatch(/^plenum-net-/);
    expect(narrow("POST", "/containers/create?name=x", JSON.stringify({ HostConfig: { Memory: 0 } }))).toBeNull();
  });
});

describe("docker beside the sandbox", () => {
  const checkout = "0f8fad5b-d9cb-469f-a165-70867728950e";

  it("is asked for only where the computer's owner allows it", () => {
    const body = JSON.stringify({ Labels: { "plenum.docker": "1" }, HostConfig: { Memory: 1, NetworkMode: "n" } });
    expect(narrow("POST", "/containers/create?name=x", body)).toBeNull();
    expect(narrow("POST", "/containers/create?name=x", body, true)).not.toBeNull();
  });

  it("starts only for a sandbox that asks, and is outside what the server can name", async () => {
    const calls: string[] = [];
    let labels: Record<string, string> = {};
    const beside = daemons(async (method: string, path: string) => {
      calls.push(`${method} ${path}`);
      if (path === `/containers/plenum-sandbox-${checkout}/json`) return { status: 200, json: { Config: { Labels: labels }, HostConfig: { NetworkMode: "n" } } };
      return { status: 200, json: { State: { Health: { Status: "healthy" } } } };
    }, { memoryBytes: 1 });
    await beside.follow("POST", `/containers/plenum-sandbox-${checkout}/start`);
    expect(calls).toHaveLength(1);
    labels = { "plenum.docker": "1" };
    await beside.follow("POST", `/containers/plenum-sandbox-${checkout}/start`);
    expect(calls).toContain(`POST /containers/plenumdind_${checkout}/start`);
    expect(await admit("POST", `/containers/plenumdind_${checkout}/exec`, JSON.stringify({ Cmd: ["id"] }))).toBeNull();
  });
});

describe("tunnel", () => {
  const upstream = createServer((req, res) => res.end(`${req.method} ${req.url}`));
  afterAll(() => void upstream.close());

  it("carries a request to the computer and the answer back", async () => {
    await new Promise<void>((done) => upstream.listen(0, "127.0.0.1", done));
    const { port } = upstream.address() as AddressInfo;
    const { link, body } = connect("test-runner", { image: "plenum-sandbox:latest", version: "1.0.0" });
    // Stands in for runner.mjs: each opened stream goes to the local server.
    const sockets = new Map<number, ReturnType<typeof dial>>();
    void (async () => {
      let pending = "";
      const reader = body.getReader();
      for (let part = await reader.read(); !part.done; part = await reader.read()) {
        const lines = (pending + Buffer.from(part.value).toString()).split("\n");
        pending = lines.pop()!;
        for (const frame of lines.map((line) => JSON.parse(line) as Frame)) {
          if (frame.t === "open") {
            const socket = dial({ port, host: "127.0.0.1" });
            sockets.set(frame.s, socket);
            socket.on("data", (data) => void link.receive([{ t: "data", s: frame.s, d: data.toString("base64") }]));
            socket.on("close", () => void link.receive([{ t: "close", s: frame.s }]));
          } else if (frame.t === "data") sockets.get(frame.s)!.write(Buffer.from(frame.d, "base64"));
        }
      }
    })();
    const path = new URL(await dockerHostOf("test-runner")).pathname;
    const ask = () => new Promise<string>((resolve, reject) => {
      request({ socketPath: path, path: "/_ping", agent: false }, async (response) => {
        let text = "";
        for await (const chunk of response) text += chunk;
        resolve(text);
      }).on("error", reject).end();
    });
    expect(await ask()).toBe("GET /_ping");
    link.close();
    await expect(ask()).rejects.toThrow();
  });
});
