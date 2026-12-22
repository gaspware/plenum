import { streamText } from "ai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { describe, expect, it, vi } from "vitest";

import {
  connectRelay, hasLocalModel, localFetch, localModels, replyToJob, setRelayModels, waitForLocalModel,
} from "./relay";
import type { RelayMessage } from "./shared";

function page(userId: string) {
  const sent: RelayMessage[] = [];
  const relay = connectRelay(userId, (m) => sent.push(m));
  setRelayModels(userId, relay.id, { ollama: ["qwen"] });
  const job = () => vi.waitFor(() => {
    const found = sent.find((m) => "job" in m);
    if (!found) throw new Error("no job yet");
    return found as Extract<RelayMessage, { job: string }>;
  });
  return { ...relay, sent, job };
}

const stream = (userId: string, onLost = () => {}) => streamText({
  model: createOpenAICompatible({ name: "ollama", baseURL: "http://127.0.0.1:11434/v1", fetch: localFetch(userId, "ollama", onLost) })("qwen"),
  prompt: "Hi",
  onError: () => {},
});

describe("local model relay", () => {
  it("streams the page's answer back, and only for its own user", async () => {
    const tab = page("ada");
    const result = stream("ada");
    const text = result.text;
    const { job } = await tab.job();
    expect(replyToJob("eve", tab.id, job, { status: 200 })).toBe(false);
    expect(setRelayModels("eve", tab.id, {})).toBe(false);
    replyToJob("ada", tab.id, job, { status: 200 });
    const chunk = { id: "1", choices: [{ index: 0, delta: { content: "Hello" }, finish_reason: "stop" }] };
    replyToJob("ada", tab.id, job, { chunk: `data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n` });
    replyToJob("ada", tab.id, job, { done: true });
    expect(await text).toBe("Hello");
    expect(localModels("eve", "ollama")).toEqual([]);
    tab.close();
  });

  it("reports a page that goes away, and resumes when one is back", async () => {
    const tab = page("bob");
    const onLost = vi.fn();
    const failed = expect(stream("bob", onLost).text).rejects.toThrow();
    await tab.job();
    tab.close();
    await failed;
    expect(onLost).toHaveBeenCalled();
    const back = waitForLocalModel("bob", "ollama", "qwen");
    expect(hasLocalModel("bob", "ollama", "qwen")).toBe(false);
    const again = page("bob");
    await back;
    again.close();
  });

  it("stops waiting when the run is stopped", async () => {
    const controller = new AbortController();
    const waiting = waitForLocalModel("cy", "ollama", "qwen", controller.signal);
    controller.abort(new Error("Stopped"));
    await expect(waiting).rejects.toThrow("Stopped");
  });
});
