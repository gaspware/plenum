import { describe, expect, it } from "vitest";

import { listModels } from "./discovery";

const answering = (status: number, body: unknown = {}) =>
  (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;

describe("listModels", () => {
  it("keeps the models that can run an agent", async () => {
    const data = [{ id: "gpt-b" }, { id: "text-embedding-3" }, { id: "gpt-audio" }, { id: "gpt-a" }];
    expect(await listModels("openai", "k", answering(200, { data }))).toEqual({ ok: true, models: ["gpt-a", "gpt-b"] });
  });

  it("drops OpenRouter models without tools", async () => {
    const data = [{ id: "a/tools", supported_parameters: ["tools"] }, { id: "a/plain", supported_parameters: [] }];
    expect(await listModels("openrouter", "k", answering(200, { data }))).toEqual({ ok: true, models: ["a/tools"] });
  });

  it("notes which models see images", async () => {
    const model = (id: string, ...input_modalities: string[]) => ({ id, architecture: { input_modalities } });
    const data = [model("a/eyes", "text", "image"), model("a/text", "text")];
    expect(await listModels("openrouter", "k", answering(200, { data })))
      .toMatchObject({ vision: { "a/eyes": true, "a/text": false } });
  });

  it("says why there are none", async () => {
    expect(await listModels("anthropic", "k", answering(401))).toEqual({ ok: false, reason: "rejected" });
    expect(await listModels("anthropic", "k", answering(500))).toEqual({ ok: false, reason: "unreachable" });
    expect(await listModels("anthropic", "k", answering(200, { data: [] }))).toEqual({ ok: false, reason: "empty" });
    const offline = (async () => { throw new Error("offline"); }) as typeof fetch;
    expect(await listModels("anthropic", "k", offline)).toEqual({ ok: false, reason: "unreachable" });
  });

  it("checks a Lumo key with an empty chat request, as the model list is public", async () => {
    const request = (status: number) => (async (_url: unknown, init?: RequestInit) =>
      init?.method === "POST" ? new Response("{}", { status }) : Response.json({ data: [{ id: "lumo-max" }] })) as typeof fetch;
    expect(await listModels("lumo", "bad", request(401))).toEqual({ ok: false, reason: "rejected" });
    expect(await listModels("lumo", "good", request(422))).toMatchObject({ ok: true, models: ["lumo-max"] });
  });
});
