import { expect, test } from "vitest";

import { problem } from "./problem";

test("prefers the server's message and explains the rest", async () => {
  expect(await problem(new Response("Wait for the run.", { status: 409 }), "Failed")).toBe("Wait for the run.");
  expect(await problem(new Response("<html>Bad gateway</html>", { status: 502 }), "Failed"))
    .toBe("Failed (error 502). The server log may say why.");
  expect(await problem(new Response(null, { status: 500 }), "Failed")).toContain("error 500");
  expect(await problem(null, "Failed")).toContain("Could not reach Plenum");
});
