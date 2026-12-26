import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { Db } from "@/db";
import * as schema from "@/db/schema";

import { createPreviewServer, type Deps } from "./server";
import {
  checkTestPassword, createTestLink, findTestLink, listTestLinks, revokeTestLink, testedWorkspaces, testTarget,
} from "./test-links";

let db: Db;
let project: { id: string; userId: string; workspace: string };

beforeAll(async () => {
  process.env.APP_ENCRYPTION_KEY = "0".repeat(64);
  const local = drizzle(new PGlite(), { schema, casing: "snake_case" });
  await migrate(local, { migrationsFolder: "drizzle" });
  db = local as unknown as Db;
  const [user] = await db.insert(schema.users).values({ login: "o", role: "owner" }).returning();
  const [row] = await db.insert(schema.projects)
    .values({ userId: user.id, repository: "o/app", baseBranch: "main", workingBranch: "w", previewPort: 3000 }).returning();
  project = { id: row.id, userId: user.id, workspace: row.id };
});

beforeEach(async () => {
  await db.delete(schema.testLinks);
});

describe("test links", () => {
  it("opens with the password until revoked or expired", async () => {
    const token = await createTestLink(db, project, "correct horse", 1);
    expect(await checkTestPassword(db, token, "wrong password")).toBeFalsy();
    const link = (await checkTestPassword(db, token, "correct horse"))!;
    expect(await testTarget(db, link.id)).toEqual({ projectId: project.workspace, port: 3000 });
    expect(await testedWorkspaces(db)).toEqual([project.workspace]);
    const later = new Date(Date.now() + 3_700_000);
    expect(await findTestLink(db, token, later)).toBeNull();
    expect(await testTarget(db, link.id, later)).toBeNull();
    await revokeTestLink(db, project.id, link.id);
    expect(await testTarget(db, link.id)).toBeNull();
  });

  it("allows two at a time and refuses short passwords", async () => {
    await expect(createTestLink(db, project, "short", 24)).rejects.toThrow("at least 8");
    await createTestLink(db, project, "password1", 24);
    await createTestLink(db, project, "password2", 24);
    await expect(createTestLink(db, project, "password3", 24)).rejects.toThrow("already");
    expect(await listTestLinks(db, project.id)).toHaveLength(2);
    await db.update(schema.testLinks).set({ expiresAt: new Date(0) }).where(eq(schema.testLinks.projectId, project.id));
    await createTestLink(db, project, "password3", 24);
  });

  it("asks a visitor for the password before showing the app", async () => {
    let live = true;
    const deps: Deps = {
      config: () => ({ origin: "http://preview.test", appOrigin: "http://app.test", secure: false }),
      resolve: async () => null,
      connect: async () => { throw new Error("nothing runs"); },
      tests: {
        find: async (token) => (live && token === "tok" ? { id: "1" } : null),
        check: async (_token, password) => (password === "password1" ? { id: "1", workspace: "w" } : null),
        resolve: async () => (live ? { projectId: "w", port: 3000 } : null),
      },
    };
    const server = createPreviewServer(deps).listen(0);
    const port = (server.address() as AddressInfo).port;
    const send = (path: string, body?: string, cookie?: string) =>
      new Promise<{ status: number; cookie: string; text: string }>((done, fail) => {
        const req = request({ port, path, method: body ? "POST" : "GET", headers: cookie ? { cookie } : {} }, (res) => {
          let text = "";
          res.on("data", (chunk) => (text += chunk));
          res.on("end", () => done({ status: res.statusCode!, cookie: res.headers["set-cookie"]?.[0]?.split(";")[0] ?? "", text }));
        });
        req.on("error", fail);
        req.end(body);
      });
    expect((await send("/__plenum/test/tok")).text).toContain("password");
    expect((await send("/__plenum/test/tok", "password=nope")).status).toBe(403);
    const opened = await send("/__plenum/test/tok", "password=password1");
    expect(opened.status).toBe(303);
    // The app itself is not running, so the answer is "waiting", not "sign in".
    expect((await send("/", undefined, opened.cookie)).status).toBe(502);
    live = false;
    expect((await send("/", undefined, opened.cookie)).status).toBe(403);
    expect((await send("/__plenum/test/tok")).status).toBe(404);
    server.close();
  });
});
