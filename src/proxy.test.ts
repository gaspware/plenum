import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { proxy } from "./proxy";

const status = (method: string, site?: string) =>
  proxy(new NextRequest("http://localhost/api/access", { method, headers: site ? { "sec-fetch-site": site } : {} })).status;

describe("proxy", () => {
  it("refuses cross-site and same-site state changes only", () => {
    expect(status("POST", "cross-site")).toBe(403);
    expect(status("DELETE", "same-site")).toBe(403);
    expect(status("POST", "same-origin")).toBe(200);
    expect(status("POST")).toBe(200);
    expect(status("GET", "cross-site")).toBe(200);
  });

  it("compares Origin with the host when there is no Sec-Fetch-Site", () => {
    const post = (origin: string) =>
      proxy(new NextRequest("http://localhost:3000/api/access", { method: "POST", headers: { origin, host: "localhost:3000" } })).status;
    expect(post("http://localhost:3000")).toBe(200);
    expect(post("http://localhost:3001")).toBe(403);
    expect(post("null")).toBe(403);
  });
});
