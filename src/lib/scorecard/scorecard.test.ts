import { randomUUID } from "node:crypto";

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { expect, it } from "vitest";

import type { Db } from "@/db";
import * as schema from "@/db/schema";

import { markDropped, scorecard, scoreRun } from "./index";

it("credits each run to the model that wrote most, with the whole run's cost", async () => {
  const client = drizzle(new PGlite(), { schema, casing: "snake_case" });
  await migrate(client, { migrationsFolder: "drizzle" });
  const db = client as unknown as Db;
  const [user] = await db.insert(schema.users).values({ login: "a" }).returning();
  const call = (runId: string, model: string, outputTokens: number, costUsd: number) =>
    db.insert(schema.modelUsage).values({
      userId: user.id, projectId: randomUUID(), repository: "r", runId, slot: "builder",
      provider: "p", model, inputTokens: 1, outputTokens, costUsd,
    });
  const [kept, undone, question] = [randomUUID(), randomUUID(), randomUUID()];
  for (const id of [kept, undone]) {
    await call(id, "planner", 1, 1);
    await call(id, "coder", 9, 2);
    await scoreRun(db, id, "done", true);
  }
  await call(question, "coder", 5, 7);
  await scoreRun(db, question, "done", false);
  await markDropped(db, [undone]);

  expect(await scorecard(db, user.id)).toEqual([
    { model: "p/coder", runs: 2, kept: 1, costUsd: 6, unpriced: false, compared: 0, won: 0 },
  ]);
});
