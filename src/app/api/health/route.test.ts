import { describe, expect, it, vi } from "vitest";

import { GET } from "./route";

const execute = vi.fn();
vi.mock("@/db", () => ({ getDb: () => ({ execute }) }));

describe("GET /api/health", () => {
  it("is ok when the database answers", async () => {
    execute.mockResolvedValueOnce({});
    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
  });

  it("returns 503 when the database is down", async () => {
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    execute.mockRejectedValueOnce(new Error("down"));
    const response = await GET();
    expect(response.status).toBe(503);
  });
});
