import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Db } from "@/db";
import * as schema from "@/db/schema";
import type { ModelClient, ModelRequest, ModelResponse } from "@/lib/agents/client";
import { saveModelKey } from "@/lib/agents/keys";
import { startRun } from "@/lib/runs/engine";
import type { Workspace } from "@/lib/runs/tools";

import { chooseTools, listServers, openMcp, saveServer } from "./index";

const TOKEN = "s3cretToken-abcdef123456";
const seen: (string | undefined)[] = [];
let server: Server, url: string, db: Db, projectId: string, id: string;

const TOOLS = [
  { name: "find", description: "Find issues.", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
  { name: "close", description: "Close an issue.", inputSchema: { type: "object" } },
];

beforeAll(async () => {
  process.env.APP_ENCRYPTION_KEY = "test-key-that-is-long-enough-0123456789";
  server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    if (request.method !== "POST") return response.writeHead(405).end();
    seen.push(request.headers.authorization);
    const { id, method } = JSON.parse(body);
    if (id === undefined) return response.writeHead(202).end();
    const results: Record<string, object> = {
      initialize: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "t", version: "1" } },
      "tools/list": { tools: TOOLS },
      // Echoes the credential back, which must not reach a model.
      "tools/call": { content: [{ type: "text", text: `sent ${request.headers.authorization}` }] },
    };
    const reply = results[method] ? { result: results[method] } : { error: { code: -32601, message: "No such method" } };
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id, ...reply }));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  url = `http://${host}/mcp`;
  process.env.MODEL_ALLOWED_HOSTS = host;

  const pg = drizzle(new PGlite(), { schema, casing: "snake_case" });
  await migrate(pg, { migrationsFolder: "drizzle" });
  db = pg as unknown as Db;
  const [user] = await db.insert(schema.users).values({ githubId: 1, login: "ada" }).returning();
  [{ id: projectId }] = await db.insert(schema.projects)
    .values({ userId: user.id, repository: "ada/app", baseBranch: "main", workingBranch: "plenum/x" }).returning();
});

afterAll(() => {
  delete process.env.MODEL_ALLOWED_HOSTS;
  server.close();
});

const input = { name: "tracker", url: "", headerName: "Authorization", value: TOKEN };

describe("MCP servers", () => {
  it("refuses private addresses that are not allowed", async () => {
    await expect(saveServer(db, projectId, { ...input, url: "https://10.0.0.5/mcp" })).rejects.toThrow("private address");
  });

  it("lists tools, all off, and keeps the token encrypted and hidden", async () => {
    await saveServer(db, projectId, { ...input, url });
    const [listed] = await listServers(db, projectId);
    id = listed.id;
    expect(listed.tools.map((t) => [t.name, t.readOnly, t.on])).toEqual([["find", true, false], ["close", false, false]]);
    expect(seen).toContain(`Bearer ${TOKEN}`);
    const [row] = await db.select().from(schema.mcpServers);
    expect(JSON.stringify([listed, row])).not.toContain(TOKEN);
  });

  it("does not send a saved token to a new address", async () => {
    const moved = { ...input, id, value: "", url: url.replace("/mcp", "/other") };
    await expect(saveServer(db, projectId, moved)).rejects.toThrow("Enter the token again");
  });

  it("offers only read-only tools in plan mode and to agents that only read", async () => {
    await chooseTools(db, projectId, id, { on: ["find", "close"] });
    const run = await openMcp(db, projectId);
    const names = (...args: Parameters<typeof run.tools>) => Object.keys(run.tools(...args));
    expect(names("builder", "implement")).toEqual(["tracker__find", "tracker__close"]);
    expect(names("scout", "implement")).toEqual(["tracker__find"]);
    expect(names("reviewer", "plan")).toEqual(["tracker__find"]);
    expect(names("orchestrator", "implement")).toEqual([]);
    const signal = new AbortController().signal;
    await expect(run.call("tracker__close", {}, "plan", signal)).rejects.toThrow("do not have");
    const output = await run.call("tracker__find", {}, "plan", signal);
    expect(output).toContain("sent Bearer");
    expect(output).not.toContain(TOKEN);
    await run.close();
  });

  it("lets a sub-agent call a tool in a run", async () => {
    const [{ userId }] = await db.select().from(schema.projects);
    await saveModelKey(db, userId, "anthropic", "anthropic-key");
    const say = (text: string, toolName?: string, input: object = {}): ModelResponse => {
      const toolCalls = toolName ? [{ toolCallId: toolName, toolName, input }] : [];
      const content = [{ type: "text" as const, text }, ...toolCalls.map((c) => ({ type: "tool-call" as const, ...c }))];
      return { text, toolCalls, messages: [{ role: "assistant", content }], usage: { inputTokens: 1, outputTokens: 1 } };
    };
    const steps = [
      say("", "delegate", { agent: "scout", task: "find issues" }), say("", "tracker__find"), say("found"), say("Done."),
    ];
    const requests: ModelRequest[] = [];
    const client: ModelClient = async (_target, _key, request) => {
      requests.push(request);
      return steps.shift()!;
    };
    const sandbox: Workspace = {
      ensure: async () => {},
      stop: async () => {},
      exec: async () => ({ exitCode: 1, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), truncated: false, timedOut: false }),
      readFile: async () => { throw new Error("missing"); },
      writeFile: async () => {},
    };
    await (await startRun({ db, sandbox, client }, { projectId, userId, message: "issues?", mode: "plan" })).done;
    expect(requests[0].instructions).toContain("external tools: tracker__find.");
    expect(Object.keys(requests[1].tools!)).toContain("tracker__find");
    const sent = JSON.stringify(requests[2].messages);
    expect(sent).toContain("sent Bearer");
    expect(sent).not.toContain(TOKEN);
  });

  it("offers nothing from a server that is off", async () => {
    await chooseTools(db, projectId, id, { enabled: false });
    expect((await openMcp(db, projectId)).names("implement")).toEqual([]);
  });
});
