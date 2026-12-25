import { createHmac, generateKeyPairSync, sign } from "node:crypto";

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import * as schema from "@/db/schema";

import { saveChannel, sendChat, type Channel } from ".";
import { handleCallback } from "./callback";
import { trusted } from "./services";

const db = drizzle(new PGlite(), { schema, casing: "snake_case" });
let channel: Channel, projectId: string, conversationId: string;

beforeAll(async () => {
  vi.stubEnv("APP_ENCRYPTION_KEY", "k".repeat(32));
  await migrate(db, { migrationsFolder: "drizzle" });
  const userId = (await db.insert(schema.users).values({ githubId: 1, login: "ada", role: "owner" }).returning())[0].id;
  projectId = (await db.insert(schema.projects)
    .values({ userId, repository: "ada/app", baseBranch: "main", workingBranch: "plenum/x" }).returning())[0].id;
  conversationId = (await db.insert(schema.conversations).values({ projectId, title: "t" }).returning())[0].id;
  channel = await saveChannel(db, userId, "telegram", { token: "t", channel: "7", userId: "7", secret: "s3" }, true);
});
afterAll(() => vi.unstubAllEnvs());

describe("telegram", () => {
  const reply = (update_id: number, from: number) => JSON.stringify({
    update_id, message: { from: { id: from }, chat: { id: 7 }, text: "use blue", reply_to_message: { message_id: 42 } },
  });
  const headers = new Headers({ "x-telegram-bot-api-secret-token": "s3" });

  it("turns a reply to an alert into a message, once, and only from the owner", async () => {
    await sendChat(db, channel.userId, { title: "Run finished", body: "ada/app", url: "u", tag: "t" },
      { projectId, conversationId }, async () => "42");
    const run = { enqueue: vi.fn(async () => conversationId), startRun: vi.fn() };
    const send = vi.fn(async () => "1");
    const call = (body: string, h = headers) => handleCallback(db, channel, h, body, run, send);
    expect((await call(reply(1, 7), new Headers())).status).toBe(401);
    await call(reply(2, 8));
    await call(reply(3, 7));
    await call(reply(3, 7));
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(run.enqueue).toHaveBeenCalledOnce();
    expect(run.enqueue).toHaveBeenCalledWith(expect.anything(), projectId, expect.objectContaining({ message: "use blue" }));
  });
});

describe("signatures", () => {
  const config = { token: "t", channel: "c", userId: "u", secret: "shh" };

  it("checks Slack's, and refuses old ones", () => {
    const now = 1_000_000_000;
    const time = String(now / 1000);
    const headers = new Headers({
      "x-slack-request-timestamp": time,
      "x-slack-signature": `v0=${createHmac("sha256", "shh").update(`v0:${time}:{}`).digest("hex")}`,
    });
    expect(trusted("slack", config, headers, "{}", now)).toBe(true);
    expect(trusted("slack", config, headers, "{ }", now)).toBe(false);
    expect(trusted("slack", config, headers, "{}", now + 600_000)).toBe(false);
  });

  it("checks Discord's", () => {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const secret = publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");
    const headers = new Headers({
      "x-signature-timestamp": "1", "x-signature-ed25519": sign(null, Buffer.from("1{}"), privateKey).toString("hex"),
    });
    expect(trusted("discord", { ...config, secret }, headers, "{}")).toBe(true);
    expect(trusted("discord", { ...config, secret }, headers, "[]")).toBe(false);
  });
});
