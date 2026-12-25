// Needs real Docker, the socket proxy, and sandbox/firewall.sh. CI's compose job runs it.
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:net";
import { networkInterfaces } from "node:os";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { sandboxConfig } from "./config";
import { Docker } from "./docker";
import { Sandboxes, sandboxNames } from "./index";

type Networks = Record<string, { IPAddress: string; Gateway: string }>;

describe.runIf(process.env.SANDBOX_IT === "1")("sandbox isolation", () => {
  const config = sandboxConfig();
  const sandboxes = new Sandboxes(config);
  const docker = new Docker(config.dockerHost);
  const [one, two] = [randomUUID(), randomUUID()];
  let host: Server;
  let port: number;

  const address = async (id: string) => {
    const info = await docker.call<{ NetworkSettings: { Networks: Networks } }>("GET", `/containers/${id}/json`);
    return Object.values(info.NetworkSettings.Networks)[0];
  };

  const reaches = async (target: string, targetPort: number) => {
    const probe = `const s = require("net").connect(${targetPort}, "${target}");
      s.setTimeout(3000, () => process.exit(1));
      s.on("connect", () => process.exit(0));
      s.on("error", () => process.exit(1));`;
    return (await sandboxes.exec(one, ["node", "-e", probe])).exitCode === 0;
  };

  beforeAll(async () => {
    host = createServer((socket) => socket.end());
    await new Promise<void>((resolve) => host.listen(0, "0.0.0.0", resolve));
    port = (host.address() as { port: number }).port;
    await sandboxes.ensure(one);
    await sandboxes.ensure(two);
  }, 60_000);

  afterAll(async () => {
    host?.close();
    await sandboxes.remove(one);
    await sandboxes.remove(two);
  }, 60_000);

  it("reaches the public internet", async () => {
    expect(await reaches("registry.npmjs.org", 443)).toBe(true);
  }, 20_000);

  it("cannot reach PostgreSQL", async () => {
    const filters = encodeURIComponent(JSON.stringify({ label: ["com.docker.compose.service=postgres"] }));
    // From the list: the Docker proxy does not let the app inspect Compose's own containers.
    const [postgres] = await docker.call<{ NetworkSettings: { Networks: Networks } }[]>("GET", `/containers/json?filters=${filters}`);
    expect(await reaches(Object.values(postgres.NetworkSettings.Networks)[0].IPAddress, 5432)).toBe(false);
  }, 20_000);

  it("cannot reach the host, on its gateway or its own address", async () => {
    const own = Object.values(networkInterfaces())
      .flat()
      .find((i) => i?.family === "IPv4" && !i.internal)!.address;
    const { Gateway } = await address(sandboxNames(one).container);
    expect(await reaches(Gateway, port)).toBe(false);
    expect(await reaches(own, port)).toBe(false);
  }, 20_000);

  it("cannot reach another project's sandbox or cloud metadata", async () => {
    await sandboxes.exec(two, ["sh", "-c", "nohup python3 -m http.server 8000 >/dev/null 2>&1 &"]);
    expect(await reaches((await address(sandboxNames(two).container)).IPAddress, 8000)).toBe(false);
    expect(await reaches("169.254.169.254", 80)).toBe(false);
  }, 20_000);

  it("passes the Server page's firewall check and reports disk usage", async () => {
    expect(await sandboxes.checkFirewall()).toBe("blocked");
    expect((await sandboxes.diskUsage())?.has(one)).toBe(true);
  }, 60_000);

  it("writes and reads files through the proxy, and rejects escapes", async () => {
    const content = "x".repeat(300_000);
    await sandboxes.writeFile(one, "dir/file.txt", content);
    expect((await sandboxes.readFile(one, "dir/file.txt")).toString()).toBe(content);
    await sandboxes.exec(one, ["ln", "-s", "/etc", "etc"]);
    await expect(sandboxes.readFile(one, "etc/passwd")).rejects.toThrow("leaves the workspace");
  }, 30_000);

  it("kills a command that runs too long", async () => {
    const result = await sandboxes.exec(one, ["sleep", "30"], { timeoutSeconds: 1 });
    expect(result.timedOut).toBe(true);
  }, 20_000);

  it("holds no app secrets", async () => {
    const { stdout } = await sandboxes.exec(one, ["env"]);
    expect(stdout.toString()).not.toMatch(/DATABASE_URL|APP_ENCRYPTION_KEY|GITHUB_APP|API_KEY/);
  });
});
