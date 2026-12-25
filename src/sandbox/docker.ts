/** Minimal Docker Engine API client, used through the socket proxy. */
import { request, type IncomingMessage, type RequestOptions } from "node:http";
import { Duplex, type Readable } from "node:stream";
import { msg } from "@/lib/i18n";

export class DockerError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "DockerError";
  }
}

export type ExecResult = {
  exitCode: number;
  stdout: Buffer;
  stderr: Buffer;
  truncated: boolean;
};

type ExecOptions = { stdin?: Buffer; maxOutputBytes: number; signal?: AbortSignal };

/** Keeps the first and last bytes of a stream, `max` in total, and drops the middle. */
function capped(max: number) {
  const headMax = Math.ceil(max / 2);
  const tailMax = max - headMax;
  const head: Buffer[] = [];
  const tail: Buffer[] = [];
  let headSize = 0;
  let tailSize = 0;
  let dropped = 0;
  return {
    push(part: Buffer) {
      const first = part.subarray(0, headMax - headSize);
      if (first.length) head.push(first);
      headSize += first.length;
      const rest = part.subarray(first.length);
      if (!rest.length) return;
      tail.push(rest);
      tailSize += rest.length;
      while (tailSize > tailMax) {
        const excess = Math.min(tailSize - tailMax, tail[0].length);
        if (excess === tail[0].length) tail.shift();
        else tail[0] = tail[0].subarray(excess);
        tailSize -= excess;
        dropped += excess;
      }
    },
    truncated: () => dropped > 0,
    result: () =>
      Buffer.concat(dropped ? [...head, Buffer.from(`\n[${dropped} bytes dropped]\n`), ...tail] : [...head, ...tail]),
  };
}

/** Collects Docker's multiplexed stream: [type, 0, 0, 0, uint32 length] then the payload. */
function demux(maxBytes: number) {
  const out = { 1: capped(maxBytes), 2: capped(maxBytes) };
  let pending = Buffer.alloc(0);
  let type: 1 | 2 = 1;
  let remaining = 0;
  return {
    push(chunk: Buffer) {
      pending = Buffer.concat([pending, chunk]);
      for (;;) {
        if (remaining === 0) {
          if (pending.length < 8) return;
          type = pending[0] === 2 ? 2 : 1;
          remaining = pending.readUInt32BE(4);
          pending = pending.subarray(8);
          continue;
        }
        if (pending.length === 0) return;
        const part = pending.subarray(0, remaining);
        pending = pending.subarray(part.length);
        remaining -= part.length;
        out[type].push(part);
      }
    },
    result: () => ({
      stdout: out[1].result(),
      stderr: out[2].result(),
      truncated: out[1].truncated() || out[2].truncated(),
    }),
  };
}

export class Docker {
  private target: RequestOptions;

  /** `host` is tcp://name:port or unix:///path/to/docker.sock */
  constructor(host: string) {
    const url = new URL(host);
    this.target =
      url.protocol === "unix:"
        ? { socketPath: url.pathname }
        : { host: url.hostname, port: url.port || 2375 };
  }

  /** Returns the parsed body. Statuses in `allow` resolve instead of throwing. */
  async call<T = unknown>(method: string, path: string, body?: object, allow: number[] = []): Promise<T> {
    const response = await this.send(method, path, body);
    const text = (await read(response)).toString();
    const status = response.statusCode ?? 0;
    if (status >= 400 && !allow.includes(status)) throw failure(status, text, method, path);
    return (text && response.headers["content-type"]?.includes("json") ? JSON.parse(text) : undefined) as T;
  }

  /** Downloads an image. Docker reports a failure inside a successful response. */
  async pull(image: string): Promise<void> {
    const tag = image.includes("@") ? "" : (image.match(/:([^/:]+)$/)?.[1] ?? "latest");
    const from = tag ? image.replace(new RegExp(`:${tag.replaceAll(".", "\\.")}$`), "") : image;
    const path = `/images/create?fromImage=${encodeURIComponent(from)}${tag && `&tag=${encodeURIComponent(tag)}`}`;
    const response = await this.send("POST", path);
    const text = (await read(response)).toString();
    const error = text.match(/"error":("(?:[^"\\]|\\.)*")/)?.[1];
    if ((response.statusCode ?? 0) >= 400 || error) {
      throw failure(response.statusCode ?? 0, error ? (JSON.parse(error) as string) : text, "POST", path);
    }
  }

  async exec(container: string, config: object, options: ExecOptions): Promise<ExecResult> {
    const { stdin, maxOutputBytes, signal } = options;
    const { Id } = await this.call<{ Id: string }>("POST", `/containers/${container}/exec`, {
      ...config,
      AttachStdin: stdin !== undefined,
      AttachStdout: true,
      AttachStderr: true,
    });
    const output = demux(maxOutputBytes);
    const stream = await this.attach(`/exec/${Id}/start`, stdin, signal);
    await new Promise<void>((resolve, reject) => {
      stream.on("data", (chunk: Buffer) => output.push(chunk));
      stream.on("end", resolve);
      stream.on("error", reject);
    });
    // The stream can close just before Docker records the exit code.
    for (let attempt = 0; ; attempt++) {
      const state = await this.call<{ Running: boolean; ExitCode: number }>("GET", `/exec/${Id}/json`);
      if (!state.Running) return { exitCode: state.ExitCode, ...output.result() };
      if (attempt === 50) throw new Error(msg("The command's output closed while it was still running"));
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  /** Runs a command and returns its stdin and stdout as one stream. */
  async stream(container: string, command: string[], env?: string[]): Promise<Duplex> {
    const { Id } = await this.call<{ Id: string }>("POST", `/containers/${container}/exec`, {
      Cmd: command,
      Env: env,
      AttachStdin: true,
      AttachStdout: true,
      AttachStderr: true,
    });
    const socket = await this.attach(`/exec/${Id}/start`, Buffer.alloc(0)) as Duplex;
    return unframe(socket);
  }

  /** Runs a command on a pseudo-terminal. The stream carries raw terminal bytes both ways. */
  async tty(container: string, command: string[], env: string[]) {
    const { Id } = await this.call<{ Id: string }>("POST", `/containers/${container}/exec`, {
      Cmd: command,
      Env: env,
      Tty: true,
      AttachStdin: true,
      AttachStdout: true,
      AttachStderr: true,
    });
    const stream = (await this.attach(`/exec/${Id}/start`, Buffer.alloc(0), undefined, true)) as Duplex;
    const resize = (cols: number, rows: number) => this.call<void>("POST", `/exec/${Id}/resize?h=${rows}&w=${cols}`);
    return { stream, resize };
  }

  private send(method: string, path: string, body?: object): Promise<IncomingMessage> {
    return new Promise((resolve, reject) => {
      const payload = body ? JSON.stringify(body) : undefined;
      const headers = payload
        ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) }
        : {};
      request({ ...this.target, method, path, headers }, resolve).on("error", reject).end(payload);
    });
  }

  /** Starts an exec. Sending stdin needs the connection upgraded to a raw stream. */
  private attach(path: string, stdin?: Buffer, signal?: AbortSignal, tty = false): Promise<Readable | Duplex> {
    return new Promise((resolve, reject) => {
      const payload = JSON.stringify({ Detach: false, Tty: tty });
      const headers = {
        "content-type": "application/json",
        "content-length": Buffer.byteLength(payload),
        ...(stdin ? { connection: "Upgrade", upgrade: "tcp" } : {}),
      };
      const req = request({ ...this.target, method: "POST", path, headers, signal });
      req.on("error", reject);
      req.on("upgrade", (_response, socket, head) => {
        if (head.length) socket.unshift(head);
        signal?.addEventListener("abort", () => socket.destroy(signal.reason), { once: true });
        socket.write(stdin!);
        resolve(socket);
      });
      req.on("response", async (response) => {
        const status = response.statusCode ?? 0;
        if (status === 200 && !stdin) return resolve(response);
        reject(failure(status, (await read(response)).toString(), "POST", path));
      });
      req.end(payload);
    });
  }
}

/** Writes go to `socket` as they are; reads are the stdout frames of Docker's multiplexed stream. */
function unframe(socket: Duplex): Duplex {
  let pending = Buffer.alloc(0);
  let remaining = 0;
  let stdout = false;
  const stream = new Duplex({
    // Once the program is gone the stream closes, which drops it from connection pools.
    allowHalfOpen: false,
    read: () => void socket.resume(),
    write: (chunk, _encoding, done) => void socket.write(chunk, done),
    final: (done) => void socket.end(done),
    destroy: (error, done) => {
      socket.destroy();
      done(error);
    },
  });
  socket.on("data", (chunk: Buffer) => {
    pending = Buffer.concat([pending, chunk]);
    for (;;) {
      if (remaining === 0) {
        if (pending.length < 8) return;
        stdout = pending[0] === 1;
        remaining = pending.readUInt32BE(4);
        pending = pending.subarray(8);
        continue;
      }
      if (pending.length === 0) return;
      const part = pending.subarray(0, remaining);
      pending = pending.subarray(part.length);
      remaining -= part.length;
      if (stdout && !stream.push(part)) socket.pause();
    }
  });
  socket.on("end", () => stream.push(null));
  socket.on("error", (error) => stream.destroy(error));
  socket.on("close", () => stream.push(null));
  return stream;
}

async function read(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

function failure(status: number, text: string, method: string, path: string) {
  return new DockerError(status, `Docker ${method} ${path} failed (${status}): ${text.slice(0, 500).trim()}`);
}
