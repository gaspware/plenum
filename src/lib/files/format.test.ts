import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, expect, it } from "vitest";

import { formatFile } from "./format";

const root = mkdtempSync(join(tmpdir(), "plenum-format-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const sandbox = {
  exec: async (_id: string, [command, ...args]: string[], options?: { stdin?: Buffer }) => {
    const done = (exitCode: number, stdout: Buffer) =>
      ({ exitCode, stdout, stderr: Buffer.alloc(0), truncated: false, timedOut: false });
    try {
      return done(0, execFileSync(command, args, { cwd: root, input: options?.stdin, stdio: "pipe" }));
    } catch (error) {
      return done((error as { status: number }).status, Buffer.alloc(0));
    }
  },
};

it("uses the nearest formatter, keeping a byte order mark", async () => {
  await expect(formatFile(sandbox, "p", "app/src/a.ts", "x")).rejects.toThrow("No formatter");
  mkdirSync(join(root, "app/node_modules/.bin"), { recursive: true });
  const prettier = join(root, "app/node_modules/.bin/prettier");
  writeFileSync(prettier, '#!/bin/sh\necho "$2"\ntr a-z A-Z\n');
  chmodSync(prettier, 0o755);
  expect(await formatFile(sandbox, "p", "app/src/a.ts", "\uFEFFabc\n")).toBe("\uFEFFapp/src/a.ts\nABC\n");
  await expect(formatFile(sandbox, "p", "../a.ts", "x")).rejects.toThrow();
});
