import { spawn, spawnSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { sandboxConfig } from "./config";
import { FEED, KILL_GROUP, RECORD_GROUP, Sandboxes, sandboxNames } from "./index";

const project = "0f8fad5b-d9cb-469f-a165-70867728950e";

/** Docker's stream framing. */
const frame = (type: number, text: string) => {
  const header = Buffer.alloc(8);
  header[0] = type;
  header.writeUInt32BE(Buffer.byteLength(text), 4);
  return Buffer.concat([header, Buffer.from(text)]);
};

describe("Sandboxes", () => {
  const calls: { method: string; url: string; body: Record<string, unknown> }[] = [];
  let server: Server;
  let sandboxes: Sandboxes;

  beforeAll(async () => {
    server = createServer(async (req, res) => {
      let text = "";
      for await (const chunk of req) text += chunk;
      calls.push({ method: req.method!, url: req.url!, body: text ? JSON.parse(text) : {} });
      const json = (status: number, body: object) =>
        res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
      if (req.url!.startsWith("/containers/json")) return json(200, []);
      if (req.url === "/networks/create") return json(409, { message: "exists" });
      if (req.url!.endsWith("/exec")) return json(201, { Id: "e1" });
      if (req.url === "/exec/e1/start") return res.end(Buffer.concat([frame(1, "outp"), frame(2, "err")]));
      if (req.url === "/exec/e1/json") return json(200, { Running: false, ExitCode: 3 });
      json(200, {});
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    sandboxes = new Sandboxes(sandboxConfig({ DOCKER_HOST: `tcp://127.0.0.1:${port}` }));
  });
  afterAll(() => server.close());

  it("creates a locked-down container and tolerates an existing network", async () => {
    await sandboxes.ensure(project);
    const create = calls.find((call) => call.url.startsWith("/containers/create"))!;
    expect(create.body).toMatchObject({
      User: "node",
      HostConfig: {
        NetworkMode: sandboxNames(project).network,
        CapDrop: ["ALL"],
        SecurityOpt: ["no-new-privileges"],
        Memory: 2048 * 1024 * 1024,
        NanoCpus: 2e9,
      },
    });
    expect(create.body).not.toHaveProperty("Env");
    expect(create.body).not.toHaveProperty("HostConfig.Binds");
    expect(sandboxNames(project).bridge).toMatch(/^plnm[0-9a-f]{10}$/);
  });

  it("runs a command with a timeout and capped output", async () => {
    const result = await sandboxes.exec(project, ["ls"], { timeoutSeconds: 9999, maxOutputBytes: 3 });
    expect(result).toMatchObject({ exitCode: 3, truncated: true, timedOut: false });
    // Over the cap, the start and the end are kept.
    expect(result.stdout.toString()).toBe("ou\n[1 bytes dropped]\np");
    expect(result.stderr.toString()).toBe("err");
    const exec = calls.find((call) => call.url.endsWith("/exec"))!;
    expect(exec.body.Cmd).toEqual(["timeout", "--signal=KILL", "600s", "ls"]);
  });

  it("refuses bad ids and paths before calling Docker", async () => {
    const before = calls.length;
    await expect(sandboxes.ensure("../x")).rejects.toThrow("Invalid project id");
    await expect(sandboxes.readFile(project, "../x")).rejects.toThrow("leaves the workspace");
    expect(calls).toHaveLength(before);
  });
});

it("ends a command's input after what was sent, though the stream stays open", async () => {
  const child = spawn("sh", ["-c", FEED, "3", "sh", "-c", "cat"]);
  let out = "";
  child.stdout.on("data", (chunk) => (out += chunk));
  child.stdin.write("abc");
  expect(await new Promise((resolve) => child.on("close", resolve))).toBe(0);
  expect(out).toBe("abc");
});

it("kills the command's process group on abort", async () => {
  const commands: string[][] = [];
  const stop = new AbortController();
  const server = createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    const json = (body: object) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (req.url!.endsWith("/exec")) {
      commands.push(JSON.parse(text).Cmd);
      return json({ Id: `e${commands.length}` });
    }
    if (req.url!.endsWith("/json")) return json({ Running: false, ExitCode: 137 });
    if (req.url === "/exec/e1/start") {
      res.writeHead(200).flushHeaders();
      stop.abort(new Error("stopped"));
      return void setTimeout(() => res.end(), 100);
    }
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const sandboxes = new Sandboxes(sandboxConfig({ DOCKER_HOST: `tcp://127.0.0.1:${port}` }));
  await expect(sandboxes.exec(project, ["sleep", "9"], { signal: stop.signal })).rejects.toThrow("stopped");
  const pidFile = commands[0].at(-3)!;
  expect(commands[0].slice(-2)).toEqual(["sleep", "9"]);
  expect(commands[1].at(-1)).toBe(pidFile);
  expect(commands[1][2]).toBe(KILL_GROUP);
  server.close();
});

// Real shells: /bin/sh in the sandbox is dash, whose `kill` is stricter than bash's.
it.runIf(process.platform === "linux")("stops a running command with the real scripts", async () => {
  const pidFile = `${tmpdir()}/plenum-kill-${process.pid}`;
  const child = spawn("timeout", ["--signal=KILL", "20s", "sh", "-c", RECORD_GROUP, pidFile, "sleep", "15"]);
  const closed = new Promise((resolve) => child.on("close", (_code, signal) => resolve(signal)));
  expect(spawnSync("sh", ["-c", KILL_GROUP, pidFile]).status).toBe(0);
  expect(await closed).toBe("SIGKILL");
  rmSync(pidFile, { force: true });
});

describe("a container made before an upgrade", () => {
  /** What Docker is asked to remove when the sandbox's container comes from another image. */
  async function removed(running: boolean) {
    const calls: string[] = [];
    const server = createServer((req, res) => {
      calls.push(`${req.method} ${req.url}`);
      const body = req.url === "/images/plenum-sandbox:latest/json" ? { Id: "sha256:new" }
        : req.url!.startsWith("/containers/plenum-sandbox-") && req.method === "GET"
          ? { Id: "abc", Image: "sha256:old", State: { Running: running } }
          : req.url!.startsWith("/containers/json") ? [] : {};
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    await new Sandboxes(sandboxConfig({ DOCKER_HOST: `tcp://127.0.0.1:${port}` })).ensure(project);
    server.close();
    return calls.filter((call) => call.startsWith("DELETE /containers/") || call.startsWith("POST /containers/create"));
  }

  it("is replaced once it has stopped, and left alone while it runs", async () => {
    expect((await removed(false)).map((call) => call.split(" ")[0])).toEqual(["DELETE", "POST"]);
    expect(await removed(true)).toEqual([]);
  });
});
