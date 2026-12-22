import { describe, expect, it } from "vitest";

import { repairNotice, type Failure } from "./notices";

const failure = (status: Failure["status"]): Failure => ({ id: "1", check: "test", sha: "a", status, reason: null });

describe("repairNotice", () => {
  it("announces a repair that ends after the first load, once", () => {
    expect(repairNotice(null, [failure("failed")])).toBe("");
    expect(repairNotice([failure("repairing")], [failure("pushed")])).toContain("pushed a fix");
    expect(repairNotice([], [failure("stopped")])).toContain("stopped");
    expect(repairNotice([failure("failed")], [failure("failed")])).toBe("");
  });
});
