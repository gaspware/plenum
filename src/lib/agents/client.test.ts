import { afterEach, expect, it, vi } from "vitest";

import { callProvider } from "./client";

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
