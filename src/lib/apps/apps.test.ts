import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, describe, expect, it, vi } from "vitest";

import type { Db } from "@/db";
import * as schema from "@/db/schema";

import { appAddress, checkApps, listApps, saveApp } from "./index";

let db: Db;

beforeAll(async () => {
  const local = drizzle(new PGlite(), { schema, casing: "snake_case" });
  await migrate(local, { migrationsFolder: "drizzle" });
  db = local as unknown as Db;
});

describe("live apps", () => {
  it("takes web addresses only", () => {
    expect(appAddress("https://example.com")).toBe("https://example.com/");
    expect(() => appAddress("ftp://example.com")).toThrow();
    expect(() => appAddress("https://a:b@example.com")).toThrow();
  });

  it("counts uptime and alerts once when an app goes down", async () => {
    const [user] = await db.insert(schema.users).values({ login: "o", role: "owner" }).returning();
    const [project] = await db.insert(schema.projects)
      .values({ userId: user.id, repository: "o/app", baseBranch: "main", workingBranch: "w" }).returning();
    await saveApp(db, project.id, "https://example.com");
    const alert = vi.fn();
    const answer = (status: number) => ({ alert, send: (async () => new Response(null, { status })) as typeof fetch });
    await checkApps(db, answer(302));
    for (let i = 0; i < 3; i++) await checkApps(db, answer(500));
    expect(alert).toHaveBeenCalledTimes(1);
    const [app] = await listApps(db, user.id);
    expect(app).toMatchObject({ down: true, uptime: 25, errors: 0, lastStatus: "Answered 500" });
  });
});
