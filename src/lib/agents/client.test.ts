import { afterEach, expect, it, vi } from "vitest";

import { callProvider } from "./client";
import { estimateCost, modelOptions, type Target } from "./models";

afterEach(() => vi.unstubAllGlobals());

const target = { provider: "openrouter", model: "m" } as const;
const request = { messages: [{ role: "user", content: "hi" } as const], maxOutputTokens: 10 };

it("streams text and reports usage", async () => {
  const chunks = [
    { choices: [{ index: 0, delta: { content: "hello" } }] },
    { choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 7, completion_tokens: 3 } },
  ];
  const body = [...chunks.map((c) => JSON.stringify(c)), "[DONE]"].map((d) => `data: ${d}\n\n`).join("");
  vi.stubGlobal("fetch", async () => new Response(body, { headers: { "content-type": "text/event-stream" } }));
  const onText = vi.fn();
  const response = await callProvider(target, "key", { ...request, onText });
  expect(response).toMatchObject({ text: "hello", usage: { inputTokens: 7, outputTokens: 3 } });
  expect(onText).toHaveBeenCalledWith("hello");
});

it("throws the provider error", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ error: { message: "bad key" } }, { status: 401 }));
  await expect(callProvider(target, "key", request)).rejects.toThrow("bad key");
});

/** The request body a call sends. The answer is an error, which is enough here. */
async function sent(
  provider: "anthropic" | "openai" | "openrouter" | "openai-compatible", model: string, cache: boolean,
  tuned: Pick<Target, "effort" | "fast"> = {},
) {
  let body = "";
  vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
    body = String(init.body);
    return Response.json({ error: { message: "no" } }, { status: 400 });
  });
  const call = callProvider(
    { provider, model, ...tuned }, "key",
    { ...request, instructions: "be brief", cache, baseURL: "http://model.test/v1" },
  );
  await expect(call).rejects.toThrow();
  return JSON.parse(body);
}

const mark = { type: "ephemeral" };

it("asks Claude models to cache only calls that are resent", async () => {
  const loop = await sent("anthropic", "claude-sonnet-5-6", true);
  expect(loop.cache_control).toEqual(mark);
  expect(loop.system).toEqual([{ type: "text", text: "be brief", cache_control: mark }]);
  expect(JSON.stringify(await sent("anthropic", "claude-sonnet-5-6", false))).not.toContain("cache_control");
  expect((await sent("openrouter", "anthropic/claude-sonnet-5.6", true)).cache_control).toEqual(mark);
  expect((await sent("openrouter", "openrouter/auto", true)).cache_control).toBeUndefined();
});

it("stops OpenAI charging for a cache write on a one-off call", async () => {
  expect((await sent("openai", "gpt-6.2-sol", false)).prompt_cache_options).toEqual({ mode: "explicit" });
  expect((await sent("openai", "gpt-6.2-sol", true)).prompt_cache_options).toBeUndefined();
});

it("prices cache reads below and cache writes above plain input", () => {
  const sonnet = { provider: "anthropic", model: "claude-sonnet-5-6" } as const;
  const cost = estimateCost(sonnet, 1_000_000, 0, { cacheReadTokens: 800_000, cacheWriteTokens: 100_000 });
  expect(cost).toBeCloseTo(0.2 + 0.25 + 0.08);
  expect(estimateCost(sonnet, 1_000_000, 0)).toBe(2);
});

it("sends effort and fast mode in each provider's own words", async () => {
  const tuned = { effort: "high", fast: true } as const;
  const claude = await sent("anthropic", "claude-opus-5-5", true, tuned);
  expect(claude).toMatchObject({ output_config: { effort: "high" }, speed: "fast", cache_control: mark });
  const openai = await sent("openai", "gpt-6.2-sol", false, tuned);
  expect(openai).toMatchObject({ reasoning: { effort: "high" }, service_tier: "fast" });
  expect(openai.prompt_cache_options).toEqual({ mode: "explicit" });
  const routed = await sent("openrouter", "anthropic/claude-sonnet-5.6", true, { effort: "low" });
  expect(routed).toMatchObject({ reasoning: { effort: "low" }, cache_control: mark });
});

it("offers only what a model takes, and prices fast mode", () => {
  const opus = { provider: "anthropic", model: "claude-opus-5-5" } as const;
  expect(modelOptions(opus)).toMatchObject({ fast: true, efforts: ["low", "medium", "high", "xhigh", "max"] });
  expect(modelOptions({ ...opus, model: "claude-sonnet-4-6" })).toMatchObject({
    fast: false, efforts: ["low", "medium", "high", "max"],
  });
  expect(modelOptions({ ...opus, model: "claude-haiku-4-5" }).efforts).toEqual([]);
  expect(modelOptions({ provider: "openrouter", model: "x/y" }, ["high", "low", "none"]).efforts).toEqual(["low", "high"]);
  expect(estimateCost({ ...opus, fast: true }, 1_000_000, 1_000_000)).toBe(2 * estimateCost(opus, 1_000_000, 1_000_000)!);
});
