import { PGlite } from "@electric-sql/pglite";
import { APICallError } from "ai";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { describe, expect, it } from "vitest";

import * as schema from "@/db/schema";

import { checkKeys, testModel } from "./check";
import { saveModelKey } from "./keys";

const list = (async () => Response.json({ data: [{ id: "claude-big" }, { id: "claude-haiku" }] })) as typeof fetch;
const failing = (statusCode: number) => async () => {
  throw new APICallError({ message: "no", url: "https://x.test", requestBodyValues: {}, statusCode, isRetryable: false });
};

describe("checkKeys", () => {
  it("picks a small model", () => {
    expect(testModel(["a-large", "a-mini:free", "a-mini"])).toBe("a-mini");
    expect(testModel(["only"])).toBe("only");
  });

  it("runs a listed model and names why it fails", async () => {
    process.env.APP_ENCRYPTION_KEY = "test-key-that-is-at-least-32-characters";
    delete process.env.ANTHROPIC_API_KEY;
    const db = drizzle(new PGlite(), { schema, casing: "snake_case" });
    await migrate(db, { migrationsFolder: "drizzle" });
    const [user] = await db.insert(schema.users).values({ login: "bob" }).returning();
    await saveModelKey(db, user.id, "anthropic", "sk-test");
    const own = async (client: Parameters<typeof checkKeys>[2]) =>
      (await checkKeys(db, user.id, client)).find((c) => c.provider === "anthropic");

    const ok = async () => ({ text: "OK", toolCalls: [], messages: [], usage: {} as never });
    expect(await own({ list, client: ok })).toEqual({ provider: "anthropic", model: "claude-haiku" });
    expect(await own({ list, client: failing(402) })).toMatchObject({ problem: "no-credit" });
    expect(await own({ list, client: failing(429) })).toMatchObject({ problem: "limited" });
  });
});
