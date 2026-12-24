import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, expect, it } from "vitest";

import * as schema from "@/db/schema";
import { createApiToken, deleteApiToken, findTokenUser, listApiTokens } from "@/lib/api-tokens";
import { createShare, readShare, revokeShare, listShares } from "@/lib/share";

import { findProject, removeMember, setMember } from "./sharing";

const db = drizzle(new PGlite(), { schema, casing: "snake_case" });
let owner: string, other: string, project: { id: string; userId: string };

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
  [{ id: owner }] = await db.insert(schema.users).values({ login: "a", role: "owner" }).returning();
  [{ id: other }] = await db.insert(schema.users).values({ login: "b", invited: true }).returning();
  [project] = await db.insert(schema.projects)
    .values({ userId: owner, repository: "a/b", baseBranch: "main", workingBranch: "work" }).returning();
});

it("gives a member their role and no more", async () => {
  const may = async (need: "viewer" | "editor" | "owner") => !!(await findProject(db, project.id, other, need));
  expect(await may("viewer")).toBe(false);
  await setMember(db, project, other, "viewer");
  expect([await may("viewer"), await may("editor")]).toEqual([true, false]);
  await setMember(db, project, other, "editor");
  expect([await may("editor"), await may("owner")]).toEqual([true, false]);
  await removeMember(db, project.id, other);
  expect(await may("viewer")).toBe(false);
});

it("shares a conversation as it was, until revoked", async () => {
  const [{ id }] = await db.insert(schema.conversations).values({ projectId: project.id, title: "t" }).returning();
  const say = (text: string) => db.insert(schema.runEvents).values({ conversationId: id, type: "user", payload: { text } });
  await say("before");
  const token = await createShare(db, id);
  await say("after");
  expect((await readShare(db, token))?.events).toHaveLength(1);
  await revokeShare(db, project.id, (await listShares(db, project.id))[0].id);
  expect(await readShare(db, token)).toBeNull();
});

it("accepts an API token until it is deleted", async () => {
  const token = (await createApiToken(db, other, "ci"))!;
  expect((await findTokenUser(db, token, new Set()))?.id).toBe(other);
  await deleteApiToken(db, other, (await listApiTokens(db, other))[0].id);
  expect(await findTokenUser(db, token, new Set())).toBeNull();
});
