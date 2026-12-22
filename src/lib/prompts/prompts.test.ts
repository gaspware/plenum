import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { expect, it } from "vitest";

import type { Db } from "@/db";
import * as schema from "@/db/schema";

import { deletePrompt, listPrompts, savePrompt } from "./index";
import { typedPrompt } from "./rules";

it("saves by name, per user", async () => {
  const instance = drizzle(new PGlite(), { schema, casing: "snake_case" });
  await migrate(instance, { migrationsFolder: "drizzle" });
  const db = instance as unknown as Db;
  const [user] = await db.insert(schema.users).values({ githubId: 1, login: "a" }).returning();
  expect(await savePrompt(db, user.id, "/Fix Tests", "one")).toBe(true);
  expect(await savePrompt(db, user.id, "fix-tests", "two")).toBe(true);
  expect(await savePrompt(db, user.id, " ", "x")).toBe(false);
  const [prompt] = await listPrompts(db, user.id);
  expect(prompt).toMatchObject({ name: "fix-tests", text: "two" });
  await deletePrompt(db, crypto.randomUUID(), prompt.id);
  expect(await listPrompts(db, user.id)).toHaveLength(1);
  await deletePrompt(db, user.id, prompt.id);
  expect(await listPrompts(db, user.id)).toEqual([]);
});

it("suggests only while the message is one /word", () => {
  expect(typedPrompt("/Fi")).toBe("fi");
  expect(typedPrompt("/")).toBe("");
  expect(typedPrompt("a /b")).toBeNull();
  expect(typedPrompt("/etc/hosts is wrong")).toBeNull();
});
