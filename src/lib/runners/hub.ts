/**
 * The computers that are connected right now. Each gets a local socket here that speaks the Docker
 * API: what is written to it travels over the connection the computer made to Plenum (see
 * runner/runner.mjs), so the rest of the app uses it like the server's own Docker. In memory: the
 * app runs as a single instance.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

export type Frame =
  | { t: "welcome"; session: string; image: string; version: string }
  | { t: "open" | "end" | "close"; s: number }
  | { t: "data"; s: number; d: string }
  | { t: "ping" };

const PING_MS = 15_000;
const SILENT_MS = 45_000;
const BUFFERED = 4 * 1024 * 1024;
const CHUNK = 64 * 1024;

export type Link = {
  session: string;
  /** Why the computer cannot be used although it is connected. */
  problem?: string;
  /** Its owner lets projects run a Docker daemon there; see runner/daemon.mjs. */
  docker: boolean;
  /** Takes what the computer sent. Resolves once it can take more. */
  receive(frames: Frame[]): Promise<void>;
  close(): void;
};

type Hub = { links: Map<string, Link>; sockets: Map<string, Promise<string>>; waiting: Set<() => void>; next: number };
// On globalThis: route bundles can each load their own copy of this module.
const shared = globalThis as { plenumRunners?: Hub };
const hub = (shared.plenumRunners ??= { links: new Map(), sockets: new Map(), waiting: new Set(), next: 0 });
const accepts = new Map<string, (socket: Socket) => void>();

export const connected = () => [...hub.links].filter(([, link]) => !link.problem).map(([id]) => id);
export const allowsDocker = (runnerId: string) => Boolean(hub.links.get(runnerId)?.docker);
export const linkOf = (runnerId: string) => hub.links.get(runnerId);
export const disconnect = (runnerId: string) => hub.links.get(runnerId)?.close();

/** A new connection from the computer: the body to answer it with. It replaces an older one. */
export function connect(runnerId: string, hello: { image: string; version: string }, docker = false) {
  disconnect(runnerId);
  const session = randomUUID();
  const sockets = new Map<number, Socket>();
  const encoder = new TextEncoder();
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  let timer: ReturnType<typeof setInterval>;
  let seen = Date.now();
  let closed = false;

  const send = (frame: Frame) => {
    if (closed) return;
    controller.enqueue(encoder.encode(`${JSON.stringify(frame)}\n`));
    if ((controller.desiredSize ?? 1) <= 0) for (const socket of sockets.values()) socket.pause();
  };
  const accept = (socket: Socket) => {
    const s = ++hub.next;
    sockets.set(s, socket);
    send({ t: "open", s });
    socket.on("data", (data: Buffer) => {
      for (let at = 0; at < data.length; at += CHUNK) send({ t: "data", s, d: data.subarray(at, at + CHUNK).toString("base64") });
    });
    socket.on("end", () => send({ t: "end", s }));
    socket.on("error", () => socket.destroy());
    socket.on("close", () => {
      if (sockets.delete(s)) send({ t: "close", s });
    });
  };
  const link: Link = {
    session,
    docker,
    async receive(frames) {
      seen = Date.now();
      for (const frame of frames) {
        if (!("s" in frame)) continue;
        const socket = sockets.get(frame.s);
        if (!socket) continue;
        if (frame.t === "data" && !socket.write(Buffer.from(frame.d, "base64"))) await drained(socket);
        else if (frame.t === "end") socket.end();
        else if (frame.t === "close") {
          sockets.delete(frame.s);
          socket.destroySoon();
        }
      }
      seen = Date.now();
    },
    close() {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      if (hub.links.get(runnerId) === link) {
        hub.links.delete(runnerId);
        accepts.delete(runnerId);
      }
      for (const socket of sockets.values()) socket.destroy();
      sockets.clear();
      try {
        controller.close();
      } catch {
        // The computer closed it first.
      }
    },
  };
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
      hub.links.set(runnerId, link);
      accepts.set(runnerId, accept);
      send({ t: "welcome", session, ...hello });
      timer = setInterval(() => (Date.now() - seen > SILENT_MS ? link.close() : send({ t: "ping" })), PING_MS);
      timer.unref();
      for (const wake of hub.waiting) wake();
    },
    pull: () => void sockets.forEach((socket) => socket.resume()),
    cancel: () => link.close(),
  }, new ByteLengthQueuingStrategy({ highWaterMark: BUFFERED }));
  return { link, body };
}

const drained = (socket: Socket) => new Promise<void>((resolve) => {
  const done = () => {
    clearTimeout(timer);
    socket.off("drain", done).off("close", done);
    resolve();
  };
  const timer = setTimeout(done, 30_000);
  socket.once("drain", done).once("close", done);
});

/** The computer's Docker address. Connections to it are dropped while the computer is away. */
export function dockerHostOf(runnerId: string): Promise<string> {
  let host = hub.sockets.get(runnerId);
  if (!host) {
    host = new Promise((resolve, reject) => {
      // Only this user may open it.
      const directory = mkdtempSync(join(tmpdir(), "plenum-"));
      const path = join(directory, "docker.sock");
      const server: Server = createServer({ allowHalfOpen: true }, (socket) => {
        const accept = accepts.get(runnerId);
        if (accept) accept(socket);
        else socket.destroy();
      });
      server.on("error", (error) => {
        hub.sockets.delete(runnerId);
        rmSync(directory, { recursive: true, force: true });
        reject(error);
      });
      server.listen(path, () => resolve(`unix://${path}`));
      server.unref();
    });
    hub.sockets.set(runnerId, host);
  }
  return host;
}

/** Waits until the computer is connected. False after `ms`, or when `signal` aborts. */
export function waitFor(runnerId: string, ms: number, signal?: AbortSignal): Promise<boolean> {
  const ready = () => connected().includes(runnerId);
  if (ready() || signal?.aborted) return Promise.resolve(ready());
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      clearInterval(poll);
      hub.waiting.delete(wake);
      signal?.removeEventListener("abort", done);
      resolve(ready());
    };
    const wake = () => ready() && done();
    const timer = setTimeout(done, ms);
    // The firewall check can clear `problem` after the connection was made.
    const poll = setInterval(wake, 1000);
    hub.waiting.add(wake);
    signal?.addEventListener("abort", done, { once: true });
  });
}
