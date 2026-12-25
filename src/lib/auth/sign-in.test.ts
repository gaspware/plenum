import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, describe, expect, it, vi } from "vitest";

import type { Db } from "@/db";
import * as schema from "@/db/schema";

import { admitAccount, approveRequest, hasAccess, revokeInvited } from "./access";
import { acceptInvite, createInvite, createOwner, createReset } from "./accounts";
import { hashPassword, verifyPassword } from "./password";
import { base32, hashCode, totpCode } from "./totp";
import { spendSecondFactor, secretPurpose } from "./two-factor";

let db: Db;

beforeAll(async () => {
  process.env.APP_ENCRYPTION_KEY = "test-key-that-is-at-least-32-characters";
  const instance = drizzle(new PGlite(), { schema, casing: "snake_case" });
  await migrate(instance, { migrationsFolder: "drizzle" });
  db = instance;
});

describe("accounts without GitHub", () => {
  it("creates one owner, invites by email once, and approves a GitLab account", async () => {
    const owner = (await createOwner(db, "ada@example.com", "a long password"))!;
    expect(owner).toMatchObject({ role: "owner", githubId: null });
    expect(await createOwner(db, "eve@example.com", "a long password")).toBeNull();

    const { token } = (await createInvite(db, "bob@example.com"))!;
    const bob = (await acceptInvite(db, token, "another password"))!;
    expect(await verifyPassword("another password", bob.passwordHash)).toBe(true);
    expect(await acceptInvite(db, token, "another password")).toBeNull();
    expect(await hasAccess(db, bob, new Set())).toBe(true);
    await revokeInvited(db, owner, bob.id);
    const [revoked] = (await db.select().from(schema.users)).filter((u) => u.id === bob.id);
    expect(await hasAccess(db, revoked, new Set())).toBe(false);

    const carl = { provider: "gitlab" as const, externalId: 5, login: "carl" };
    expect(await admitAccount(db, carl, new Set(["carl"]))).toBeNull();
    await approveRequest(db, owner, 5, "gitlab");
    expect(await admitAccount(db, carl, new Set())).toMatchObject({ role: "member", githubId: null });
  });

  it("takes each two-factor code once", async () => {
    // RFC 6238, appendix B.
    const secret = base32(Buffer.from("12345678901234567890"));
    expect(totpCode(secret, 1, 8)).toBe("94287082");

    const [user] = await db.select().from(schema.users);
    const { encrypt } = await import("@/lib/crypto");
    await db.update(schema.users).set({
      totpSecret: encrypt(secret, secretPurpose(user.id)), totpEnabledAt: new Date(), recoveryCodes: [hashCode("abcde-12345")],
    });
    const code = totpCode(secret, Math.floor(Date.now() / 30_000));
    expect(await spendSecondFactor(db, user.id, code)).toBe(true);
    expect(await spendSecondFactor(db, user.id, code)).toBe(false);
    expect(await spendSecondFactor(db, user.id, "ABCDE12345")).toBe(true);
    expect(await spendSecondFactor(db, user.id, "abcde-12345")).toBe(false);
  });
});

describe("forgotten password", () => {
  it("resets the password without granting access the account did not have", async () => {
    vi.stubEnv("ALLOWED_GITHUB_LOGINS", "dee");
    await db.delete(schema.users);
    const passwordHash = await hashPassword("a long password");
    await db.insert(schema.users).values({ email: "dee@example.com", login: "dee", githubId: 9, passwordHash });
    expect(await createReset(db, "nobody@example.com")).toBeNull();

    const token = (await createReset(db, "dee@example.com"))!;
    const dee = (await acceptInvite(db, token, "another password"))!;
    expect(dee.invited).toBe(false);
    expect(await verifyPassword("another password", dee.passwordHash)).toBe(true);

    vi.stubEnv("ALLOWED_GITHUB_LOGINS", "");
    expect(await createReset(db, "dee@example.com")).toBeNull();
    vi.unstubAllEnvs();
  });
});
