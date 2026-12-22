/**
 * Passes model requests to a Plenum page open on the user's PC, which calls the model server there.
 * In memory: one app instance.
 */
import { randomUUID } from "node:crypto";

import { LOCAL_PROVIDERS, type LocalModelList, type LocalProvider, type RelayMessage, type RelayReply } from "./shared";

/** A page that says nothing about a job for this long is asleep or gone. Above a hidden tab's timer throttling. */
const SILENCE_MS = 90_000;
const MAX_MODELS = 200;

type Job = { reply: (reply: RelayReply) => void; lose: () => void };
type Relay = {
  userId: string;
  models: LocalModelList;
  send: (message: RelayMessage) => void;
  drop: () => void;
  jobs: Map<string, Job>;
};

const shared = globalThis as { plenumRelays?: Map<string, Relay>; plenumRelayWaiters?: Set<() => void> };
const relays = (shared.plenumRelays ??= new Map<string, Relay>());
const waiters = (shared.plenumRelayWaiters ??= new Set<() => void>());

export class LocalUnavailableError extends Error {
  constructor() {
    super("The model runs on your PC. Open Plenum there, with the model server running.");
    this.name = "LocalUnavailableError";
  }
}

export function connectRelay(userId: string, send: Relay["send"], end: () => void = () => {}) {
  const id = randomUUID();
  const close = () => {
    const relay = relays.get(id);
    if (!relay) return;
    relays.delete(id);
    for (const job of relay.jobs.values()) job.lose();
  };
  const drop = () => {
    close();
    end();
  };
  relays.set(id, { userId, models: {}, send, drop, jobs: new Map() });
  send({ relay: id });
  return { id, close };
}

/** What a page found. False when the relay is not this user's, or gone. */
export function setRelayModels(userId: string, id: string, models: unknown) {
  const relay = relays.get(id);
  if (relay?.userId !== userId) return false;
  const found: LocalModelList = {};
  for (const provider of LOCAL_PROVIDERS) {
    const list = (models as LocalModelList | null)?.[provider];
    if (!Array.isArray(list)) continue;
    found[provider] = list.filter((m) => typeof m === "string" && m.length <= 200).slice(0, MAX_MODELS);
  }
  relay.models = found;
  for (const wake of waiters) wake();
  return true;
}

const mine = (userId: string) => [...relays.values()].filter((relay) => relay.userId === userId);

export const localModels = (userId: string, provider: LocalProvider) =>
  [...new Set(mine(userId).flatMap((relay) => relay.models[provider] ?? []))].sort();

/** The newest page that has the model. */
const relayFor = (userId: string, provider: LocalProvider, model: string) =>
  mine(userId).findLast((relay) => relay.models[provider]?.includes(model));

export const hasLocalModel = (userId: string, provider: LocalProvider, model: string) =>
  Boolean(relayFor(userId, provider, model));

/** Resolves once a page offers the model; rejects when the run is stopped. */
export function waitForLocalModel(userId: string, provider: LocalProvider, model: string, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const check = () => {
      if (!signal?.aborted && !hasLocalModel(userId, provider, model)) return;
      waiters.delete(check);
      signal?.removeEventListener("abort", check);
      if (signal?.aborted) reject(signal.reason);
      else resolve();
    };
    waiters.add(check);
    signal?.addEventListener("abort", check);
    check();
  });
}

export function replyToJob(userId: string, relayId: string, jobId: string, reply: RelayReply) {
  const relay = relays.get(relayId);
  const job = relay?.userId === userId ? relay.jobs.get(jobId) : undefined;
  job?.reply(reply);
  return Boolean(job);
}

/** A `fetch` for the chat completions call, answered by the user's PC. `onLost` says the page went away. */
export function localFetch(userId: string, provider: LocalProvider, onLost: () => void): typeof fetch {
  return async (_url, init) => {
    const body = String(init?.body);
    const signal = init?.signal;
    signal?.throwIfAborted();
    const relay = relayFor(userId, provider, (JSON.parse(body) as { model: string }).model);
    if (!relay) {
      onLost();
      throw new LocalUnavailableError();
    }
    const id = randomUUID();
    return new Promise<Response>((resolve, reject) => {
      const encoder = new TextEncoder();
      let stream!: ReadableStreamDefaultController<Uint8Array>;
      let timer: ReturnType<typeof setTimeout>;
      const readable = new ReadableStream<Uint8Array>({
        start: (controller) => void (stream = controller),
        cancel: () => {
          finish();
          relay.send({ cancel: id });
        },
      });
      const finish = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        relay.jobs.delete(id);
      };
      const fail = (error: unknown) => {
        finish();
        reject(error);
        stream.error(error);
      };
      const abort = () => {
        fail(signal!.reason);
        relay.send({ cancel: id });
      };
      const wait = () => {
        clearTimeout(timer);
        timer = setTimeout(relay.drop, SILENCE_MS);
      };
      relay.jobs.set(id, {
        reply: ({ status, chunk, done, error }) => {
          wait();
          if (error) return fail(new Error(error));
          if (status) resolve(new Response(readable, { status, headers: {
            "content-type": status === 200 ? "text/event-stream" : "application/json",
          } }));
          if (chunk) stream.enqueue(encoder.encode(chunk));
          if (done) {
            finish();
            stream.close();
          }
        },
        lose: () => {
          onLost();
          fail(new LocalUnavailableError());
        },
      });
      signal?.addEventListener("abort", abort);
      wait();
      relay.send({ job: id, provider, body });
    });
  };
}
