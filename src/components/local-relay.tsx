"use client";

/** While this page is open, makes the server's model requests to Ollama or LM Studio on this PC. */
import { useEffect } from "react";

import { msg } from "@/lib/i18n";
import {
  LOCAL_PROVIDERS, LOCAL_SETTING, LOCAL_URLS,
  type LocalModelList, type LocalProvider, type RelayMessage, type RelayReply,
} from "@/lib/local/shared";

const PROBE_MS = 30_000;
const FLUSH_MS = 100;
const PING_MS = 15_000;

export async function findLocalModels(): Promise<LocalModelList> {
  const found: LocalModelList = {};
  await Promise.all(LOCAL_PROVIDERS.map(async (provider) => {
    try {
      const response = await fetch(`${LOCAL_URLS[provider]}/models`, { signal: AbortSignal.timeout(5_000) });
      const { data } = (await response.json()) as { data?: { id: string }[] };
      // Embedding models cannot chat.
      const models = (data ?? []).map((m) => m.id).filter((id) => !/embed/i.test(id));
      if (models.length) found[provider] = models;
    } catch {
      // Not running, or it does not allow this site.
    }
  }));
  return found;
}

const post = (body: unknown) =>
  fetch("/api/local", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

async function run(relay: string, job: string, provider: LocalProvider, body: string, controller: AbortController) {
  // One request at a time, so the parts arrive in order.
  let sending = Promise.resolve();
  let pending = "";
  const send = (reply: RelayReply) =>
    (sending = sending.then(async () => {
      const response = await post({ relay, job, ...reply });
      if (!response.ok) controller.abort();
    }).catch(() => controller.abort()));
  const flush = () => {
    if (!pending) return;
    void send({ chunk: pending });
    pending = "";
  };
  const flusher = setInterval(flush, FLUSH_MS);
  const ping = setInterval(() => void send({}), PING_MS);
  try {
    const response = await fetch(`${LOCAL_URLS[provider]}/chat/completions`, {
      method: "POST", headers: { "content-type": "application/json" }, body, signal: controller.signal,
    });
    void send({ status: response.status });
    const decoder = new TextDecoder();
    const reader = response.body!.getReader();
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      pending += decoder.decode(part.value, { stream: true });
    }
    flush();
    await send({ done: true });
  } catch {
    if (!controller.signal.aborted) await send({ error: msg("Could not reach the model server on your PC.") });
  } finally {
    clearInterval(flusher);
    clearInterval(ping);
  }
}

export function LocalRelay() {
  useEffect(() => {
    let source: EventSource | undefined;
    let relay = "";
    let models: LocalModelList = {};
    let stopped = false;
    const jobs = new Map<string, AbortController>();

    const disconnect = () => {
      source?.close();
      source = undefined;
      relay = "";
      for (const controller of jobs.values()) controller.abort();
    };

    const connect = () => {
      source = new EventSource("/api/local");
      source.onmessage = ({ data }) => {
        const message = JSON.parse(data) as RelayMessage;
        if ("relay" in message) {
          // A reconnect is a new relay; what the old one was doing is lost.
          for (const controller of jobs.values()) controller.abort();
          relay = message.relay;
          void post({ relay, models });
        } else if ("cancel" in message) {
          jobs.get(message.cancel)?.abort();
        } else {
          const controller = new AbortController();
          jobs.set(message.job, controller);
          void run(relay, message.job, message.provider, message.body, controller)
            .finally(() => jobs.delete(message.job));
        }
      };
    };

    const probe = async () => {
      if (localStorage.getItem(LOCAL_SETTING) !== "on") return disconnect();
      models = await findLocalModels();
      if (stopped) return;
      if (!Object.keys(models).length) {
        // Jobs in progress show the server is there, whatever the listing said.
        if (!jobs.size) disconnect();
      } else if (!source || source.readyState === EventSource.CLOSED) connect();
      else if (relay) void post({ relay, models });
    };

    void probe();
    const timer = setInterval(probe, PROBE_MS);
    window.addEventListener(LOCAL_SETTING, probe);
    return () => {
      stopped = true;
      clearInterval(timer);
      window.removeEventListener(LOCAL_SETTING, probe);
      disconnect();
    };
  }, []);
  return null;
}
