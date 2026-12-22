import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { callProvider } from "./client";
import { listModels, providerModels } from "./discovery";
import { parseEndpoint } from "./endpoint";
import { assertReachable, isPublicAddress } from "./guarded-fetch";

const server = createServer((request, response) => {
  if (request.url === "/moved/models") return void response.writeHead(302, { location: "/v1/models" }).end();
  if (request.url === "/v1/chat/completions") {
    response.writeHead(200, { "content-type": "text/event-stream" });
    return void response.end(`data: {"choices":[{"delta":{"content":"hi"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n`);
  }
  response.end(JSON.stringify({ data: [{ id: "llama" }] }));
});
let port: number;
beforeAll(async () => {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => void server.close());

const list = (base: string) => listModels("openai-compatible", "", undefined, base);

describe("guarded addresses", () => {
  it("tells public from private", () => {
    for (const ip of ["8.8.8.8", "2606:4700::1111"]) expect(isPublicAddress(ip), ip).toBe(true);
    for (const ip of ["127.0.0.1", "10.0.0.5", "172.18.0.2", "169.254.169.254", "::1", "fd00::1", "::ffff:127.0.0.1"]) {
      expect(isPublicAddress(ip), ip).toBe(false);
    }
  });

  it("blocks private hosts, by address or by name", async () => {
    for (const host of ["127.0.0.1", "localhost", "[::1]"]) {
      expect(await list(`http://${host}:${port}/v1`)).toEqual({ ok: false, reason: "blocked" });
      await expect(assertReachable(new URL(`http://${host}:${port}`))).rejects.toThrow("private address");
    }
  });

  it("reaches allowed hosts, without following redirects", async () => {
    vi.stubEnv("MODEL_ALLOWED_HOSTS", `127.0.0.1:${port}`);
    expect(await list(`http://127.0.0.1:${port}/v1`)).toEqual({ ok: true, models: ["llama"] });
    expect(await list(`http://127.0.0.1:${port}/moved`)).toEqual({ ok: false, reason: "unreachable" });
    vi.unstubAllEnvs();
  });

  it("streams a model call through the guard", async () => {
    vi.stubEnv("MODEL_ALLOWED_HOSTS", `127.0.0.1:${port}`);
    const target = { provider: "openai-compatible", model: "llama" } as const;
    const request = { messages: [{ role: "user" as const, content: "hello" }], maxOutputTokens: 10 };
    const response = await callProvider(target, "", { ...request, baseURL: `http://127.0.0.1:${port}/v1` });
    expect(response.text).toBe("hi");
    vi.unstubAllEnvs();
  });
});

describe("endpoints", () => {
  it("offers typed model names when the API cannot list any", async () => {
    const request = (async () => new Response("", { status: 404 })) as typeof fetch;
    const credential = { apiKey: "", baseUrl: "https://example.test/v1", models: ["mine"] };
    expect(await providerModels("openai-compatible", credential, { request })).toEqual({ ok: true, models: ["mine"] });
  });

  it("validates the form", () => {
    const form = (baseUrl: string, models = "") => {
      const data = new FormData();
      data.set("baseUrl", baseUrl);
      data.set("models", models);
      return parseEndpoint(data);
    };
    expect(form("https://x.test/v1/", "a\nb, a")).toMatchObject({ baseUrl: "https://x.test/v1", models: ["a", "b"] });
    for (const bad of ["", "ftp://x.test", "https://u:p@x.test", "https://x.test?a=1"]) expect(form(bad)).toBeNull();
  });
});
