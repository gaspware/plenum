import type { Duplex } from "node:stream";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { Sandboxes } from "./index";

const project = "5b0e1c9a-7d1f-4f0e-9d6a-2f4b8c3a1e77";

/** Needs Docker and the sandbox image; CI's compose job sets SANDBOX_IT. */
describe.runIf(process.env.SANDBOX_IT)("interactive terminal", () => {
  const sandboxes = new Sandboxes();
  beforeAll(() => sandboxes.ensure(project), 60_000);
  afterAll(() => sandboxes.remove(project), 60_000);

  const running = async () =>
    (await sandboxes.exec(project, ["sh", "-c", "cat /proc/[0-9]*/cmdline 2>/dev/null | tr '\\0' ' '; true"]))
      .stdout.toString();

  async function open(id: string) {
    const terminal = await sandboxes.terminal(project, id, { cols: 100, rows: 30 });
    let output = "";
    (terminal.stream as Duplex).on("data", (chunk) => (output += chunk));
    const type = (line: string) => terminal.stream.write(line);
    const see = (text: string) => expect.poll(() => output, { timeout: 5000 }).toContain(text);
    return { ...terminal, type, see };
  }

  const started = (name: string) => expect.poll(running, { timeout: 5000 }).toContain(name);

  it("is a real terminal that resizes and interrupts", async () => {
    const { resize, type, see } = await open("t1");
    type("stty size; echo $PLENUM_TERMINAL\n");
    await see("30 100\r\nt1");
    await resize(132, 40);
    type("stty size\n");
    await see("40 132");
    type("sleep 100\n");
    await started("sleep 100");
    type("\x03");
    type("echo after-$((1+1))\n");
    await see("after-2");
    await sandboxes.killTerminals(project, {});
  }, 30_000);

  it("kills what one terminal started, also in the background, and leaves the others", async () => {
    const first = await open("t2");
    const second = await open("t3");
    first.type("nohup sleep 301 >/dev/null 2>&1 & sleep 302\n");
    second.type("sleep 303\n");
    for (const command of ["sleep 301", "sleep 302", "sleep 303"]) await started(command);
    await sandboxes.killTerminals(project, { only: "t2" });
    await expect.poll(running, { timeout: 5000 }).not.toMatch(/sleep 30[12]/);
    expect(await running()).toContain("sleep 303");
    await sandboxes.killTerminals(project, { keep: [] });
    await expect.poll(running, { timeout: 5000 }).not.toContain("sleep 303");
  }, 30_000);
});
