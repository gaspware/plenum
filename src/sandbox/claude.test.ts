import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { claudeKey, ClaudeSandboxes, CONFIG_DIR } from "./claude";
import { claudeConfig, sandboxConfig } from "./config";
import { Sandboxes } from "./index";

const checkout = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const user = "3f333df6-90a4-4fda-8dd3-9485d27cee36";

describe("Claude Code containers", () => {
  const calls: { method: string; url: string; body: Record<string, unknown> }[] = [];
  let listed: { Names: string[] }[] = [];
  let server: Server;
  let host: string;

  beforeAll(async () => {
    server = createServer(async (req, res) => {
      let text = "";
      for await (const chunk of req) text += chunk;
      calls.push({ method: req.method!, url: decodeURIComponent(req.url!), body: text ? JSON.parse(text) : {} });
      res.setHeader("content-type", "application/json");
      res.end(req.url!.startsWith("/containers/json") ? JSON.stringify(listed) : "{}");
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    host = `tcp://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => void server.close());
  beforeEach(() => {
    calls.length = 0;
    listed = [];
  });

  const config = () => sandboxConfig({ DOCKER_HOST: host });
  const claude = () => new ClaudeSandboxes(user, config(), claudeConfig({ CLAUDE_CODE: "1" }));
  const created = () => calls.find((c) => c.url.startsWith("/containers/create"))!;

  it("is off unless the operator turns it on", async () => {
    expect(claudeConfig({ CLAUDE_CODE_CHAT: "1" })).toMatchObject({ enabled: false, chat: false });
    await expect(new ClaudeSandboxes(user, config(), claudeConfig({})).ensure(claudeKey(checkout))).rejects.toThrow(/not turned on/);
    expect(calls).toEqual([]);
  });

  it("mounts the checkout and the user's login, with the sandbox's limits", async () => {
    await claude().ensure(claudeKey(checkout));
    expect(created().url).toContain(`name=plenum-claude-${checkout}`);
    expect(created().body.HostConfig).toMatchObject({
      Memory: 4096 * 1024 * 1024,
      CapDrop: ["ALL"],
      NetworkMode: `plenum-cnet-${checkout}`,
      Mounts: [
        { Source: `plenum-workspace-${checkout}`, Target: "/workspace" },
        { Source: `plenum-claude-login-${user}`, Target: CONFIG_DIR },
      ],
    });
  });

  it("never gives the login to the sandbox that agents use", async () => {
    await new Sandboxes(config()).ensure(checkout);
    expect(JSON.stringify(created().body)).not.toContain("claude");
  });

  it("goes with its checkout, before the workspace volume", async () => {
    await new Sandboxes(config()).discard(checkout);
    const deleted = calls.filter((c) => c.method === "DELETE").map((c) => c.url);
    expect(deleted.indexOf(`/containers/plenum-claude-${checkout}?force=true`)).toBeLessThan(
      deleted.indexOf(`/volumes/plenum-workspace-${checkout}`),
    );
    expect(deleted).not.toContain(`/volumes/plenum-claude-login-${user}`);
  });

  it("signs out by removing the user's containers and login", async () => {
    listed = [{ Names: [`/plenum-claude-${checkout}`] }];
    await claude().signOut(user);
    expect(calls[0].url).toContain(`plenum.user=${user}`);
    expect(calls.slice(1).map((c) => c.url)).toEqual([
      `/containers/plenum-claude-${checkout}?force=true`,
      `/volumes/plenum-claude-login-${user}`,
    ]);
  });
});
