import { PassThrough } from "node:stream";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  clampSize, closeTerminal, listTerminals, MAX_TERMINALS, openTerminal, SCROLLBACK_BYTES, TerminalLimitError,
  watchTerminal, writeTerminal, type TerminalSandbox,
} from "./sessions";

const checkout = "0f8fad5b-d9cb-469f-a165-70867728950e";

function fake() {
  const streams: PassThrough[] = [];
  const written: string[] = [];
  const sandbox = {
    ensure: vi.fn(async () => {}),
    killTerminals: vi.fn(async () => {}),
    terminal: vi.fn(async () => {
      // Output is pushed by the test; input is recorded.
      const stream = new PassThrough();
      stream.write = ((data: string) => (written.push(data), true)) as typeof stream.write;
      streams.push(stream);
      return { stream, resize: async () => {} };
    }),
  } satisfies TerminalSandbox;
  const open = () => openTerminal(sandbox, { projectId: "p", checkout, size: clampSize(80, 24) });
  return { sandbox, streams, written, open };
}

function watch(id: string) {
  const seen: Buffer[] = [];
  let ended = false;
  const stop = watchTerminal(id, { data: (chunk) => seen.push(chunk), end: () => (ended = true) });
  return { stop, text: () => Buffer.concat(seen).toString(), ended: () => ended };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

afterEach(async () => {
  for (const { id } of listTerminals(checkout)) await closeTerminal(id);
});

describe("terminal sessions", () => {
  it("replays output to a later watcher, without keep-alive bytes", async () => {
    const { streams, written, open } = fake();
    const { id } = await open();
    const first = watch(id);
    streams[0].push(Buffer.from("$ ls\0"));
    streams[0].push(Buffer.from("\0"));
    await settle();
    const second = watch(id);
    expect([first.text(), second.text()]).toEqual(["$ ls", "$ ls"]);
    expect(writeTerminal(id, "pwd\n")).toBe(true);
    expect(written).toEqual(["pwd\n"]);
  });

  it("keeps only the most recent output", async () => {
    const { streams, open } = fake();
    const { id } = await open();
    streams[0].push(Buffer.alloc(SCROLLBACK_BYTES, "a"));
    streams[0].push(Buffer.from("end"));
    await settle();
    const { text } = watch(id);
    expect(text()).toHaveLength(SCROLLBACK_BYTES);
    expect(text().endsWith("aend")).toBe(true);
  });

  it("limits terminals per checkout, also while they start", async () => {
    const { open } = fake();
    const opened = Array.from({ length: MAX_TERMINALS + 1 }, open);
    await expect(opened[MAX_TERMINALS]).rejects.toThrow(TerminalLimitError);
    await Promise.all(opened.slice(0, MAX_TERMINALS));
    expect(listTerminals(checkout)).toHaveLength(MAX_TERMINALS);
  });

  it("forgets a shell that ends and kills what a closed one started", async () => {
    const { sandbox, streams, open } = fake();
    const first = await open();
    const second = await open();
    const watcher = watch(first.id);
    streams[0].destroy();
    await settle();
    expect(watcher.ended()).toBe(true);
    expect(writeTerminal(first.id, "x")).toBe(false);
    await closeTerminal(second.id);
    expect(sandbox.killTerminals).toHaveBeenLastCalledWith(checkout, { only: second.id });
    expect(listTerminals(checkout)).toEqual([]);
  });

  it("stops shells from before a restart, and keeps none of a failed start", async () => {
    const { sandbox, open } = fake();
    const { id } = await open();
    expect(sandbox.killTerminals).toHaveBeenLastCalledWith(checkout, { keep: [id] });
    sandbox.terminal.mockRejectedValueOnce(new Error("no"));
    await expect(open()).rejects.toThrow("no");
    expect(listTerminals(checkout)).toEqual([{ id }]);
  });
});
