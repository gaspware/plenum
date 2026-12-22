import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { describe, expect, it } from "vitest";

import * as schema from "@/db/schema";

import { parseCaps } from "./caps-form";
import { monthUsage, parseMonth } from ".";

describe("usage", () => {
  it("totals one month by day, project and model, for one user", async () => {
    const db = drizzle(new PGlite(), { schema, casing: "snake_case" });
    await migrate(db, { migrationsFolder: "drizzle" });
    const [ada, bob] = await db.insert(schema.users)
      .values([{ githubId: 1, login: "ada" }, { githubId: 2, login: "bob" }]).returning();
    const base = {
      userId: ada.id, projectId: crypto.randomUUID(), repository: "a/b", runId: crypto.randomUUID(),
      slot: "builder" as const, provider: "anthropic", model: "m", inputTokens: 10, outputTokens: 5,
      costUsd: 1, createdAt: new Date("2026-02-01T00:00:00Z"),
    };
    await db.insert(schema.modelUsage).values([
      base,
      { ...base, model: "free", costUsd: null, createdAt: new Date("2026-02-28T23:59:00Z") },
      { ...base, createdAt: new Date("2026-03-01T00:00:00Z") },
      { ...base, userId: bob.id },
    ]);
    const usage = await monthUsage(db, ada.id, new Date("2026-02-01T00:00:00Z"));
    expect(usage.total).toEqual({ inputTokens: 20, outputTokens: 10, costUsd: 1, calls: 2, unpricedTokens: 15 });
    expect(usage.days).toHaveLength(28);
    expect([usage.days[0].calls, usage.days[27].calls]).toEqual([1, 1]);
    expect(usage.projects).toEqual([expect.objectContaining({ label: "a/b", deleted: true, calls: 2 })]);
    expect(usage.models.map((m) => m.key)).toEqual(["anthropic/m", "anthropic/free"]);
  });

  it("reads the month from the address, never past the current one", () => {
    const now = new Date("2026-12-22T12:00:00Z");
    const month = (v: unknown) => parseMonth(v, now).toISOString().slice(0, 7);
    expect([month("2026-03"), month("2027-01"), month("2026-13"), month(undefined)])
      .toEqual(["2026-03", "2026-12", "2026-12", "2026-12"]);
  });

  it("reads caps, with blank for none", () => {
    const form = (monthlyUsd: string, monthlyTokens: string) => {
      const data = new FormData();
      data.set("monthlyUsd", monthlyUsd);
      data.set("monthlyTokens", monthlyTokens);
      return data;
    };
    expect(parseCaps(form("12.5", ""))).toEqual({ monthlyUsd: 12.5, monthlyTokens: null });
    expect(parseCaps(form("", "0"))).toEqual({ monthlyUsd: null, monthlyTokens: 0 });
    expect(parseCaps(form("-1", ""))).toBeNull();
    expect(parseCaps(form("", "lots"))).toBeNull();
  });
});
