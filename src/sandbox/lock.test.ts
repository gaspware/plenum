import { describe, expect, it } from "vitest";

import { withWriteLock } from "./lock";

const task = (log: string[], name: string, ms: number) => async () => {
  log.push(`start ${name}`);
  await new Promise((resolve) => setTimeout(resolve, ms));
  log.push(`end ${name}`);
};

describe("withWriteLock", () => {
  it("serialises writers of one project, not of different projects", async () => {
    const log: string[] = [];
    await Promise.all([
      withWriteLock("a", task(log, "a1", 20)),
      withWriteLock("a", task(log, "a2", 1)),
      withWriteLock("b", task(log, "b1", 1)),
    ]);
    expect(log.indexOf("start a2")).toBeGreaterThan(log.indexOf("end a1"));
    expect(log.indexOf("end b1")).toBeLessThan(log.indexOf("end a1"));
  });

  it("releases the lock after a failure", async () => {
    const failed = withWriteLock("c", () => Promise.reject(new Error("boom")));
    await expect(failed).rejects.toThrow("boom");
    await expect(withWriteLock("c", async () => 1)).resolves.toBe(1);
  });
});
