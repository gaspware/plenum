import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { Db } from "@/db";
import * as schema from "@/db/schema";
import { DEFAULT_LIMITS, saveAccountLimits, saveLimits, usageTotals } from "@/lib/agents/budget";
import type { ModelClient, ModelRequest } from "@/lib/agents/client";
import { saveModelKey } from "@/lib/agents/keys";
import { anchors } from "@/lib/ui/diff";

import { diffHash, dropReview, fitDiff, getReview, numberDiff, reviewChanges, setFindingStatus } from "./index";

const DIFF = `diff --git a/src/a.ts b/src/a.ts
index 1..2 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,2 +1,3 @@
 const a = 1;
-const b = 2;
+const b = 3;
+const token = "ghp_abcdefghijklmnopqrstuvwxyz0123";
`;

let db: Db;
let project: { id: string };
let userId: string;

beforeAll(async () => {
  process.env.APP_ENCRYPTION_KEY = "test-key-that-is-at-least-32-characters";
  for (const name of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "OPENROUTER_API_KEY"]) delete process.env[name];
  const instance = drizzle(new PGlite(), { schema, casing: "snake_case" });
  await migrate(instance, { migrationsFolder: "drizzle" });
  db = instance;
});

beforeEach(async () => {
  await db.delete(schema.users);
  const [user] = await db.insert(schema.users).values({ githubId: 1, login: "ada" }).returning();
  [project] = await db.insert(schema.projects)
    .values({ userId: user.id, repository: "a/b", baseBranch: "main", workingBranch: "plenum/x" }).returning();
  userId = user.id;
  await saveModelKey(db, userId, "anthropic", "anthropic-key");
});

function model(input?: object, text = "") {
  const requests: ModelRequest[] = [];
  const client: ModelClient = async (_target, _key, request) => {
    requests.push(request);
    const toolCalls = input ? [{ toolCallId: "1", toolName: "report_review", input }] : [];
    return { text, toolCalls, messages: [], usage: { inputTokens: 10, outputTokens: 5 } };
  };
  return { client, requests };
}

const finding = { path: "b/src/a.ts", line: 2, severity: "bug", title: "Wrong value", detail: "Use 2." };
const review = (client: ModelClient) => reviewChanges(db, { project, userId, diff: DIFF }, client);

describe("diff helpers", () => {
  it("numbers the new file's lines and anchors them", () => {
    expect(numberDiff(DIFF)).toContain("2 +const b = 3;");
    expect(anchors(DIFF).filter(Boolean)).toEqual(["src/a.ts:1", "src/a.ts:2", "src/a.ts:3"]);
  });

  it("leaves out whole files that do not fit", () => {
    const big = `diff --git a/big b/big\n+${"x".repeat(500)}\n`;
    expect(fitDiff(big + DIFF, 400)).toEqual({ text: DIFF, skipped: ["big"] });
  });
});

describe("review", () => {
  it("redacts the diff, stores the comments and counts the tokens", async () => {
    const { client, requests } = model({ summary: "Changes b.", findings: [finding, { path: 1 }] });
    const saved = await review(client);
    expect(JSON.stringify(requests[0].messages)).not.toContain("ghp_");
    expect(saved).toMatchObject({ diffHash: diffHash(DIFF), summary: "Changes b." });
    expect(saved.findings).toEqual([{ ...finding, id: 1, path: "src/a.ts", status: "open" }]);
    expect(await usageTotals(db, "projectId", project.id)).toMatchObject({ inputTokens: 10, outputTokens: 5 });
    await review(client);
    expect(await db.$count(schema.reviews)).toBe(1);
  });

  it("reads JSON from a model that does not call the tool, and refuses other answers", async () => {
    const answered = await review(model(undefined, 'Sure: {"summary":"Fine.","findings":[]}').client);
    expect(answered.findings).toEqual([]);
    await expect(review(model(undefined, "Looks good").client)).rejects.toThrow("did not return a review");
  });

  it("is stopped by the run, project and monthly limits", async () => {
    const { client, requests } = model({ summary: "", findings: [] });
    await saveLimits(db, project.id, { ...DEFAULT_LIMITS, runTokens: 1 });
    await expect(review(client)).rejects.toThrow("run token budget");
    await saveLimits(db, project.id, { ...DEFAULT_LIMITS, projectTokens: 1 });
    await expect(review(client)).rejects.toThrow("project token budget");
    await saveLimits(db, project.id, DEFAULT_LIMITS);
    await saveAccountLimits(db, userId, { monthlyUsd: null, monthlyTokens: 1 });
    await expect(review(client)).rejects.toThrow("monthly token cap");
    expect(requests).toHaveLength(0);
  });

  it("keeps a finding's status until the review is dropped", async () => {
    const saved = await review(model({ summary: "", findings: [finding] }).client);
    expect(await setFindingStatus(db, project, saved.id, [1], "dismissed")).toBe(true);
    expect((await getReview(db, project))?.findings[0].status).toBe("dismissed");
    await dropReview(db, project);
    expect(await setFindingStatus(db, project, saved.id, [1], "open")).toBe(false);
  });
});
