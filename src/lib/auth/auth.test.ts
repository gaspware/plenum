import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Db } from "@/db";
import * as schema from "@/db/schema";
import { missingSignInConfig } from "@/lib/config";
import { GitHubAuthError, type GitHubClient, type UserTokens } from "@/lib/github";

import { admit, approvedPeople, approveRequest, hasAccess, mayRunFor, pendingRequests, revokeAccess } from "./access";
import { createSession, findSessionUser } from "./session";
import { getUserToken, ReauthRequiredError, saveUserTokens } from "./tokens";

let db: Db;
const allowed = new Set(["ada", "bob"]);
const ada = { id: 1, login: "Ada" };
const bob = { id: 2, login: "bob" };
const eve = { id: 3, login: "eve" };

const tokens = (name: string, expiresInMs: number): UserTokens => ({
  accessToken: `access-${name}`,
  refreshToken: `refresh-${name}`,
  accessExpiresAt: new Date(Date.now() + expiresInMs),
  refreshExpiresAt: new Date(Date.now() + 86_400_000),
});

const client = (refresh: GitHubClient["refresh"]): GitHubClient => ({
  refresh,
  exchangeCode: vi.fn(),
  getUser: vi.fn(),
});

beforeAll(async () => {
  process.env.APP_ENCRYPTION_KEY = "test-key-that-is-at-least-32-characters";
  const instance = drizzle(new PGlite(), { schema, casing: "snake_case" });
  await migrate(instance, { migrationsFolder: "drizzle" });
  db = instance;
});

beforeEach(async () => {
  await db.delete(schema.users);
  await db.delete(schema.accessRequests);
});

describe("revokeAccess", () => {
  it("lets the owner remove an approved person, ending their sessions and unattended work", async () => {
    const owner = (await admit(db, ada, allowed))!;
    await admit(db, eve, allowed);
    await approveRequest(db, owner, eve.id);
    const member = (await admit(db, eve, allowed))!;
    const cookie = await createSession(db, member.id);
    expect(await approvedPeople(db, allowed)).toMatchObject([{ login: "eve" }]);

    expect(await revokeAccess(db, member, eve.id)).toBe(false);
    expect(await revokeAccess(db, owner, eve.id)).toBe(true);
    expect(await findSessionUser(db, cookie)).toBeNull();
    expect(await mayRunFor(db, member.id, allowed)).toBe(false);
    expect(await mayRunFor(db, owner.id, allowed)).toBe(true);
    expect(await admit(db, eve, allowed)).toBeNull();
  });
});

describe("admit", () => {
  it("makes the first allowlisted sign-in the owner and later ones members", async () => {
    expect(await admit(db, ada, allowed)).toMatchObject({ role: "owner" });
    expect(await admit(db, bob, allowed)).toMatchObject({ role: "member" });
    expect(await admit(db, ada, allowed)).toMatchObject({ role: "owner" });
  });

  it("refuses everyone while the allowlist is unset", async () => {
    expect(await admit(db, ada, new Set())).toBeNull();
    expect(await db.select().from(schema.users)).toHaveLength(0);
  });

  it("refuses a login that is not listed, even before there is an owner", async () => {
    expect(await admit(db, eve, allowed)).toBeNull();
    expect(await pendingRequests(db)).toHaveLength(0);
  });

  it("lets only the owner approve a refused login", async () => {
    const owner = (await admit(db, ada, allowed))!;
    const member = (await admit(db, bob, allowed))!;
    expect(await admit(db, eve, allowed)).toBeNull();
    expect(await pendingRequests(db)).toMatchObject([{ login: "eve" }]);
    expect(await approveRequest(db, member, eve.id)).toBe(false);
    expect(await approveRequest(db, owner, eve.id)).toBe(true);
    expect(await admit(db, eve, allowed)).toMatchObject({ role: "member" });
  });

  it("removes access when a member leaves the allowlist", async () => {
    await admit(db, ada, allowed);
    const member = (await admit(db, bob, allowed))!;
    expect(await hasAccess(db, member, new Set(["ada"]))).toBe(false);
  });
});

describe("sign-in configuration", () => {
  it("stays closed without an encryption key", () => {
    expect(missingSignInConfig({ APP_ENCRYPTION_KEY: "short" })).toContain("APP_ENCRYPTION_KEY");
  });
});

describe("sessions and tokens", () => {
  it("accepts only its own encrypted cookie", async () => {
    const user = (await admit(db, ada, allowed))!;
    const cookie = await createSession(db, user.id);
    expect(await findSessionUser(db, cookie)).toMatchObject({ id: user.id });
    const [{ id }] = await db.select().from(schema.sessions);
    expect(await findSessionUser(db, id)).toBeNull();
  });

  it("stores tokens encrypted and refreshes them before expiry", async () => {
    const { id } = (await admit(db, ada, allowed))!;
    await saveUserTokens(db, id, tokens("old", 60_000));
    const [row] = await db.select().from(schema.githubTokens);
    expect(JSON.stringify(row)).not.toContain("-old");

    const refresh = vi.fn(async () => tokens("new", 3_600_000));
    expect(await getUserToken(db, id, client(refresh))).toBe("access-new");
    expect(await getUserToken(db, id, client(refresh))).toBe("access-new");
    expect(refresh).toHaveBeenCalledExactlyOnceWith("refresh-old");
  });

  it("asks for a new sign-in when GitHub refuses the refresh, but not on an outage", async () => {
    const { id } = (await admit(db, ada, allowed))!;
    await saveUserTokens(db, id, tokens("old", 0));
    const outage = client(async () => { throw new Error("offline"); });
    await expect(getUserToken(db, id, outage)).rejects.toThrow("offline");
    expect(await db.select().from(schema.githubTokens)).toHaveLength(1);

    const revoked = client(async () => { throw new GitHubAuthError("bad_refresh_token"); });
    await expect(getUserToken(db, id, revoked)).rejects.toThrow(ReauthRequiredError);
    expect(await db.select().from(schema.githubTokens)).toHaveLength(0);
  });
});
