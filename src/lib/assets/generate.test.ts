import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Db } from "@/db";
import * as schema from "@/db/schema";
import { createRun, saveMemberLimits, usageTotals } from "@/lib/agents/budget";
import { saveModelKey, saveSoundKey } from "@/lib/agents/keys";

import { generateAsset, type AssetRequest } from "./generate";

let db: Db;
let ids: { userId: string; projectId: string; runId: string };
const writeFile = vi.fn(async () => {});
const PNG = Buffer.from("89504e470d0a1a0a0000", "hex");
const image = () => vi.fn(async () => Response.json({ data: [{ b64_json: PNG.toString("base64") }], usage: { input_tokens: 10, output_tokens: 1000 } }));
const make = (request: AssetRequest, send: typeof fetch) =>
  generateAsset({ db, projectId: ids.projectId, runId: ids.runId, sandbox: { writeFile }, checkout: ids.projectId, request, send });

beforeAll(async () => {
  process.env.APP_ENCRYPTION_KEY = "test-key-that-is-at-least-32-characters";
  for (const name of ["OPENAI_API_KEY", "GEMINI_API_KEY"]) delete process.env[name];
  const instance = drizzle(new PGlite(), { schema, casing: "snake_case" });
  await migrate(instance, { migrationsFolder: "drizzle" });
  db = instance;
});

beforeEach(async () => {
  writeFile.mockClear();
  await db.delete(schema.users);
  const [user] = await db.insert(schema.users).values({ githubId: 1, login: "ada" }).returning();
  const [project] = await db.insert(schema.projects)
    .values({ userId: user.id, repository: "a/b", baseBranch: "main", workingBranch: "plenum/x" }).returning();
  const run = await createRun(db, project.id);
  ids = { userId: user.id, projectId: project.id, runId: run.id };
  await saveModelKey(db, user.id, "openai", "openai-key");
});

describe("generating assets", () => {
  it("saves an image under the type it is, and records what it cost", async () => {
    const made = await make({ kind: "image", path: "art/hero.jpg", prompt: "a hero" }, image());
    expect(made.path).toBe("art/hero.png");
    expect(writeFile).toHaveBeenCalledOnce();
    expect(await usageTotals(db, "projectId", ids.projectId)).toMatchObject({ outputTokens: 1000, costUsd: made.costUsd });
  });

  it("is stopped by a member's limit before anything is sent", async () => {
    await saveMemberLimits(db, ids.userId, { monthlyUsd: 0.01, monthlyTokens: null, maxTasks: null });
    const send = image();
    await expect(make({ kind: "image", path: "a.png", prompt: "x" }, send)).rejects.toThrow("member cost budget");
    expect(send).not.toHaveBeenCalled();
  });

  it("makes sounds with its own key and records nothing for a refusal", async () => {
    const request: AssetRequest = { kind: "sound", path: "jump.mp3", prompt: "jump", seconds: 3 };
    await expect(make(request, image())).rejects.toThrow("ElevenLabs");
    await saveSoundKey(db, ids.userId, "sound-key");
    await expect(make(request, async () => new Response("no", { status: 401 }))).rejects.toThrow("401");
    expect((await usageTotals(db, "projectId", ids.projectId)).calls).toBe(0);
    expect((await make(request, async () => new Response("mp3"))).costUsd).toBeCloseTo(0.006);
  });

  it("refuses a path outside the repository without paying", async () => {
    const send = image();
    await expect(make({ kind: "image", path: "../x.png", prompt: "x" }, send)).rejects.toThrow("workspace");
    expect(send).not.toHaveBeenCalled();
  });
});
