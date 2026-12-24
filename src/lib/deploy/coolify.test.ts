import { describe, expect, it, vi } from "vitest";

import { coolify } from "./coolify";

const answer = (body: unknown, status = 200) => vi.fn<typeof fetch>(async () => Response.json(body, { status }));
const connection = { url: "https://c.example.com/", token: "t" };

describe("coolify", () => {
  it("deploys with the token and reads the visible log lines", async () => {
    const send = answer({ deployments: [{ deployment_uuid: "d1" }] });
    expect(await coolify(connection, send).deploy("abc")).toBe("d1");
    expect(send.mock.calls[0]).toEqual(["https://c.example.com/api/v1/deploy?uuid=abc",
      expect.objectContaining({ method: "POST", headers: expect.objectContaining({ Authorization: "Bearer t" }) })]);
    const logs = JSON.stringify([{ output: "a" }, { output: "secret", hidden: true }, { output: "b" }]);
    expect(await coolify(connection, answer({ logs })).deploymentLog("d1")).toBe("a\nb");
  });

  it("says when the token is refused", async () => {
    await expect(coolify(connection, answer({}, 401)).apps()).rejects.toThrow("refused the token");
  });
});
