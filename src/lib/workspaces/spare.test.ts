import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { Db } from "@/db";
import * as schema from "@/db/schema";
import { saveUserTokens } from "@/lib/auth/tokens";
import type { GitHubClient } from "@/lib/github";
import { indexedFiles } from "@/db/schema";
import { DEFAULT_PER_STEP, estimatePlan } from "@/lib/plans/estimate";
import { getGuide, refreshGuide, setAutoGuide, writeGuide } from "@/lib/guide";
import { saveModelKey } from "@/lib/agents/keys";
import type { ModelClient } from "@/lib/agents/client";

import { checkoutOf, createConversation, prepareCheckout, type CloneDeps } from "./index";
import { prepareSpares, type SpareDeps } from "./spare";

let db: Db;
let projectId: string;
let userId: string;
let head: string;
const calls: string[] = [];

const clone: CloneDeps = {
  github: {} as GitHubClient,
  app: {
    listRepositories: async () => [{ id: 1, installationId: 2, fullName: "ada/app", defaultBranch: "main" }],
    createCloneToken: async () => "clone-token",
    revokeToken: async () => {},
  } as unknown as CloneDeps["app"],
  clone: async () => void calls.push("clone"),
  setup: async () => (calls.push("setup"), false),
  git: (async ({ script }) => {
    const out = script.includes("rev-parse HEAD") ? "old" : script.includes("FETCH_HEAD") ? head : "";
    if (script.includes("reset")) calls.push("reset");
    return { exitCode: 0, stdout: Buffer.from(out), stderr: Buffer.from("") };
  }) as CloneDeps["git"],
};
const deps: SpareDeps = {
  clone, room: async () => true, maxRunning: 2,
  sandboxes: {
    ensure: async () => void calls.push("ensure"), stop: async () => void calls.push("stop"),
    running: async () => [], remove: async () => {},
  },
};

beforeAll(async () => {
  process.env.APP_ENCRYPTION_KEY = "test-key-that-is-at-least-32-characters";
  const instance = drizzle(new PGlite(), { schema, casing: "snake_case" });
  await migrate(instance, { migrationsFolder: "drizzle" });
  db = instance;
});

beforeEach(async () => {
  await db.delete(schema.users);
  const [user] = await db.insert(schema.users).values({ githubId: 1, login: "ada" }).returning();
  const [project] = await db.insert(schema.projects)
    .values({ userId: user.id, repository: "ada/app", baseBranch: "main", workingBranch: "plenum/x", fasterStarts: true })
    .returning();
  userId = user.id;
  projectId = project.id;
  const later = new Date(Date.now() + 60 * 60_000);
  await saveUserTokens(db, userId, { accessToken: "a", refreshToken: "r", accessExpiresAt: later, refreshExpiresAt: later });
  calls.length = 0;
});

const task = () => createConversation(db, projectId, { title: "t" });
const spares = () => db.select().from(schema.workspaces).where(eq(schema.workspaces.spare, true));

async function use(workspaceId: string) {
  const [project] = await db.select().from(schema.projects).where(eq(schema.projects.id, projectId));
  await prepareCheckout(db, await checkoutOf(db, project, workspaceId), clone);
}

describe("faster starts", () => {
  it("prepares one checkout once a project has a task, and the next task takes it", async () => {
    await prepareSpares(db, deps);
    expect(await spares()).toHaveLength(0);
    await task();
    await prepareSpares(db, deps);
    await prepareSpares(db, deps);
    const [spare] = await spares();
    expect(calls).toEqual(["clone", "setup", "ensure", "stop"]);

    calls.length = 0;
    head = "new";
    const next = await task();
    expect(next.workspaceId).toBe(spare.id);
    expect(await spares()).toHaveLength(0);
    await use(spare.id);
    expect(calls).toEqual(["reset", "setup"]);
    calls.length = 0;
    await use(spare.id);
    expect(calls).toEqual([]);
  });

  it("changes nothing in a taken checkout that is up to date", async () => {
    await task();
    await prepareSpares(db, deps);
    head = "old";
    calls.length = 0;
    await use((await task()).workspaceId!);
    expect(calls).toEqual([]);
  });

  it("prepares nothing during an emergency stop", async () => {
    await task();
    await db.update(schema.users).set({ stoppedAt: new Date() }).where(eq(schema.users.id, userId));
    await prepareSpares(db, deps);
    expect(await spares()).toHaveLength(0);
    expect(calls).toEqual([]);
  });

  it("leaves no checkout behind when preparing fails", async () => {
    await task();
    await expect(prepareSpares(db, { ...deps, clone: { ...clone, clone: async () => { throw new Error("no"); } } }))
      .rejects.toThrow("no");
    expect(await spares()).toHaveLength(0);
  });
});

describe("cost estimate", () => {
  const plan = "## Steps\n1. One\n2. Two\n";

  it("guesses without history, then goes by what builds here used", async () => {
    await saveModelKey(db, userId, "anthropic", "key");
    const guess = await estimatePlan(db, projectId, userId, plan);
    expect(guess.builds).toBe(0);
    expect(guess.usd![0]).toBeGreaterThan(0);
    const perStep = Object.values(DEFAULT_PER_STEP).reduce((sum, t) => sum + t.input + t.output, 0);
    expect(guess.tokens).toEqual([perStep, perStep * 4]);

    const [row] = await db.insert(schema.plans).values({ projectId, title: "p", content: plan }).returning();
    const [run] = await db.insert(schema.runs).values({ projectId, planId: row.id }).returning();
    await db.insert(schema.modelUsage).values({
      userId, projectId, repository: "ada/app", runId: run.id, slot: "builder", provider: "anthropic",
      model: "claude-sonnet-5-6", inputTokens: 2_000, outputTokens: 200, costUsd: 0.003,
    });
    const known = await estimatePlan(db, projectId, userId, plan);
    expect(known).toMatchObject({ builds: 1, tokens: [1_100, 4_400], overBudget: false });
  });
});

describe("project guide", () => {
  const client: ModelClient = async () =>
    ({ text: "# Guide", toolCalls: [], messages: [], usage: { inputTokens: 1, outputTokens: 1 } }) as unknown as Awaited<ReturnType<ModelClient>>;

  it("is written from the indexed files, and kept up to date only when asked", async () => {
    await saveModelKey(db, userId, "anthropic", "key");
    await expect(writeGuide(db, projectId, "en", client)).rejects.toThrow("Run a task first");
    await db.insert(indexedFiles).values({ projectId, path: "README.md", content: "An app." });
    await refreshGuide(db, projectId, client);
    expect((await getGuide(db, projectId)).content).toBe("");
    await setAutoGuide(db, projectId, true);
    await refreshGuide(db, projectId, client);
    expect(await getGuide(db, projectId)).toMatchObject({ content: "# Guide", auto: true, changes: 0 });
  });
});
