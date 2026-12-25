import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, expect, it } from "vitest";

import * as schema from "@/db/schema";
import { setMember } from "@/lib/projects/sharing";

import { searchAll } from "./index";
import { indexFiles } from "./index-files";

const db = drizzle(new PGlite(), { schema, casing: "snake_case" });
let owner: string, other: string, project: { id: string; userId: string }, conversationId: string;

const sandbox = (rows: string[], truncated = false) => ({
  exec: async () => ({ exitCode: 0, stdout: Buffer.from(rows.join("\n")), stderr: Buffer.from(""), truncated, timedOut: false }),
});
const index = (rows: string[], truncated?: boolean) =>
  indexFiles(db, sandbox(rows, truncated), { projectId: project.id, workspace: project.id, conversationId });
const count = async (userId: string, query = "needle") =>
  Object.fromEntries(Object.entries(await searchAll(db, userId, query)).map(([kind, hits]) => [kind, hits.length]));

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
  [{ id: owner }] = await db.insert(schema.users).values({ login: "a", role: "owner" }).returning();
  [{ id: other }] = await db.insert(schema.users).values({ login: "b", invited: true }).returning();
  [project] = await db.insert(schema.projects)
    .values({ userId: owner, repository: "a/b", baseBranch: "main", workingBranch: "work" }).returning();
  [{ id: conversationId }] = await db.insert(schema.conversations).values({ projectId: project.id, title: "Needle chat" }).returning();
  await db.insert(schema.plans).values({ projectId: project.id, conversationId, title: "p", content: "find the needle" });
  await db.insert(schema.boardTasks).values({ userId: owner, projectId: project.id, prompt: "needle task", position: 1 });
  await index(["src/a.ts\u00001\u0000first", "src/a.ts\u00002\u0000a Needle here", ""]);
});

it("finds everything for the owner, with the matching line", async () => {
  expect(await count(owner)).toEqual({ chats: 1, plans: 1, tasks: 1, files: 1 });
  expect((await searchAll(db, owner, "needle")).files[0]).toMatchObject({ path: "src/a.ts", line: 2, snippet: "a Needle here" });
  expect((await count(owner, "%_")).files).toBe(0);
});

it("shows others only what their role allows", async () => {
  const nothing = { chats: 0, plans: 0, tasks: 0, files: 0 };
  expect(await count(other)).toEqual(nothing);
  await setMember(db, project, other, "viewer");
  expect(await count(other)).toEqual({ ...nothing, chats: 1 });
  await setMember(db, project, other, "editor");
  expect(await count(other)).toEqual({ ...nothing, chats: 1, plans: 1, files: 1 });
});

it("replaces the index and drops a line that was cut", async () => {
  await index(["b.ts\u00001\u0000needle", "c.ts\u00001\u0000nee"], true);
  expect((await searchAll(db, owner, "nee")).files.map((f) => f.path)).toEqual(["b.ts"]);
});
