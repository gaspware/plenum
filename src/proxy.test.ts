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
});
