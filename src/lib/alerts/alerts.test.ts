import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { createECDH, randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import * as schema from "@/db/schema";

import { listDevices, MAX_DEVICES, removeDevice, saveAlertSettings, sendAlert, subscribeDevice } from ".";
import { sendPush, vapidKeys } from "./push";
import { parseSubscription } from "./subscription";

const db = drizzle(new PGlite(), { schema, casing: "snake_case" });
const browser = createECDH("prime256v1");
browser.generateKeys();
const keys = { p256dh: browser.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") };
const target = (name: string) => ({ endpoint: `https://push.example.com/${name}`, ...keys });

let userId: string, projectId: string;

beforeAll(async () => {
  vi.stubEnv("APP_ENCRYPTION_KEY", "k".repeat(32));
  vi.stubEnv("APP_URL", "https://plenum.example.com");
  await migrate(db, { migrationsFolder: "drizzle" });
  userId = (await db.insert(schema.users).values({ githubId: 1, login: "ada" }).returning())[0].id;
  projectId = (await db.insert(schema.projects)
    .values({ userId, repository: "ada/app", baseBranch: "main", workingBranch: "plenum/x" }).returning())[0].id;
});
afterAll(() => vi.unstubAllEnvs());
beforeEach(async () => {
  await db.delete(schema.pushSubscriptions);
  await db.delete(schema.alertSettings);
});

describe("sendAlert", () => {
  const senders = () => ({ push: vi.fn(async () => "sent" as const), email: vi.fn(async () => true) });

  it("sends a fixed title, the repository and a link to the conversation", async () => {
    await subscribeDevice(db, userId, target("a"), "Chrome on Mac");
    const send = senders();
    await sendAlert(db, { projectId, conversationId: "c1", alert: "plan" }, send);
    expect(send.push).toHaveBeenCalledWith(expect.anything(), {
      title: "Plan ready for your review", body: "ada/app", tag: "c1",
      url: `https://plenum.example.com/projects/${projectId}?conversation=c1`,
    });
  });

  it("skips the kinds the user turned off", async () => {
    await subscribeDevice(db, userId, target("a"), "x");
    await saveAlertSettings(db, userId, { finished: false, failed: true, needsYou: true });
    const send = senders();
    await sendAlert(db, { projectId, alert: "finished" }, send);
    await sendAlert(db, { projectId, alert: "repair_pushed" }, send);
    expect(send.push).not.toHaveBeenCalled();
    await sendAlert(db, { projectId, alert: "interrupted" }, send);
    expect(send.push).toHaveBeenCalledOnce();
  });

  it("emails only with SMTP configured and an address saved", async () => {
    await saveAlertSettings(db, userId, { finished: true, failed: true, needsYou: true, email: "ada@example.com" });
    const send = senders();
    await sendAlert(db, { projectId, alert: "failed" }, send);
    expect(send.email).not.toHaveBeenCalled();
    vi.stubEnv("SMTP_URL", "smtp://localhost");
    vi.stubEnv("SMTP_FROM", "plenum@example.com");
    await sendAlert(db, { projectId, alert: "failed" }, send);
    expect(send.email).toHaveBeenCalledWith("ada@example.com", expect.objectContaining({ title: "Run failed" }), "en");
  });

  it("forgets subscriptions the push service dropped", async () => {
    await subscribeDevice(db, userId, target("a"), "x");
    await sendAlert(db, { projectId, alert: "failed" }, { ...senders(), push: vi.fn(async () => "gone" as const) });
    expect(await listDevices(db, userId)).toEqual([]);
  });
});

describe("devices", () => {
  it("keeps one row per browser, a limited number per user, and only removes the owner's", async () => {
    await subscribeDevice(db, userId, target("a"), "old");
    await subscribeDevice(db, userId, target("a"), "new");
    expect((await listDevices(db, userId)).map((d) => d.device)).toEqual(["new"]);
    for (let i = 0; i < MAX_DEVICES + 2; i++) await subscribeDevice(db, userId, target(`n${i}`), "x");
    const devices = await listDevices(db, userId);
    expect(devices).toHaveLength(MAX_DEVICES);
    await removeDevice(db, "00000000-0000-4000-8000-000000000009", { id: devices[0].id });
    expect(await listDevices(db, userId)).toHaveLength(MAX_DEVICES);
  });
});

describe("push", () => {
  const payload = { title: "Run finished", body: "ada/app", url: "https://plenum.example.com/", tag: "t" };

  it("derives the same server key every time", () => {
    expect(vapidKeys()).toEqual(vapidKeys());
    expect(Buffer.from(vapidKeys().publicKey, "base64url")).toHaveLength(65);
  });

  it("posts an encrypted, signed message and reports dead subscriptions", async () => {
    const send = vi.fn<typeof fetch>(async () => new Response(null, { status: 201 }));
    expect(await sendPush(target("a"), payload, send)).toBe("sent");
    const [url, init] = send.mock.calls[0];
    expect(url).toBe("https://push.example.com/a");
    expect(init!.headers).toMatchObject({ "Content-Encoding": "aes128gcm", Authorization: expect.stringMatching(/^vapid /) });
    expect(Buffer.from(init!.body as Uint8Array).toString()).not.toContain("ada/app");
    expect(await sendPush(target("a"), payload, async () => new Response(null, { status: 410 }))).toBe("gone");
  });

  it("accepts only https endpoints with well-formed keys", () => {
    const value = { endpoint: target("a").endpoint, keys };
    expect(parseSubscription(value)).toEqual(target("a"));
    expect(parseSubscription({ ...value, endpoint: "http://push.example.com/a" })).toBeNull();
    expect(parseSubscription({ ...value, keys: { ...keys, auth: "short" } })).toBeNull();
    expect(parseSubscription(null)).toBeNull();
  });
});
