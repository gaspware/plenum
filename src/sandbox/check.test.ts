import { describe, expect, it } from "vitest";

import { checkAgents } from "./check";
import { sandboxConfig } from "./config";
import type { Docker } from "./docker";

describe("checkAgents", () => {
  it("reports the version and sign-in, and removes its container", async () => {
    const calls: string[] = [];
    const docker = {
      call: async (method: string, path: string) => void calls.push(`${method} ${path}`),
      exec: async (_: string, { Cmd }: { Cmd: string[] }) =>
        ({ exitCode: Cmd.includes("status") ? 1 : 0, stdout: Buffer.from("2.0\n"), stderr: Buffer.alloc(0), truncated: false }),
    } as unknown as Docker;
    expect(await checkAgents("u1", sandboxConfig({}), docker, ["claude", "opencode"])).toEqual([
      { agent: "claude", works: true, version: "2.0", signedIn: false },
      { agent: "opencode", works: true, version: "2.0" },
    ]);
    expect(calls.filter((c) => c.startsWith("DELETE /containers/plenum-check-"))).toHaveLength(2);
  });
});
