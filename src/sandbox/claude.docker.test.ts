import type { Duplex } from "node:stream";

import { afterAll, describe, expect, it } from "vitest";

import { claudeKey, ClaudeSandboxes } from "./claude";
import { claudeConfig, sandboxConfig } from "./config";
import { Sandboxes } from "./index";

const checkout = "9b2d7c10-1f3a-4f7e-8a54-6d0f1c2b3a49";
const user = "1c0a2f58-6b7d-4a0e-9c3f-5e2d8b4a7f16";

/** Needs Docker and a sandbox image built with CLAUDE_CODE=1. */
describe.runIf(process.env.SANDBOX_IT)("Claude Code container", () => {
  const sandboxes = new Sandboxes();
  const claude = new ClaudeSandboxes(user, sandboxConfig(), claudeConfig({ CLAUDE_CODE: "1" }));
  const key = claudeKey(checkout);
  afterAll(async () => {
    await sandboxes.remove(checkout);
    await claude.signOut(user);
  }, 60_000);

  it("shares the files but not the login with the agents' sandbox", async () => {
    await sandboxes.ensure(checkout);
    await claude.ensure(key);
    const terminal = await claude.terminal(key, "t1", { cols: 200, rows: 40 });
    let output = "";
    (terminal.stream as Duplex).on("data", (chunk) => (output += chunk));
    // Leaves Claude Code's first screen for the shell behind it.
    await expect.poll(() => output, { timeout: 20_000 }).not.toBe("");
    terminal.stream.write("\x03");
    await new Promise((done) => setTimeout(done, 500));
    terminal.stream.write("\x03");
    await new Promise((done) => setTimeout(done, 2000));
    terminal.stream.write("echo secret > $CLAUDE_CONFIG_DIR/probe; echo shared > /workspace/probe; echo done-$((1+1))\n");
    await expect.poll(() => output, { timeout: 10_000 }).toContain("done-2");

    const seen = await sandboxes.exec(checkout, ["sh", "-c", "cat /workspace/probe; cat /home/node/.claude/probe || echo no-login"]);
    expect(seen.stdout.toString()).toBe("shared\nno-login\n");
  }, 60_000);

  it("answers a chat message, here by saying it is not signed in", async () => {
    const stream = await claude.chat(key, "", "hello");
    let output = "";
    for await (const chunk of stream) output += chunk;
    expect(output).toContain("Not logged in");
    expect(output).toContain('"type":"plenum_exit"');
  }, 90_000);
});
