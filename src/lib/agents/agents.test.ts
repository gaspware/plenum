import { PGlite } from "@electric-sql/pglite";
import { APICallError, RetryError } from "ai";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Db } from "@/db";
import * as schema from "@/db/schema";

import {
  BudgetError, countSubagentCall, createRun, DEFAULT_LIMITS, saveAccountLimits, saveLimits, usageTotals,
} from "./budget";
import { callAgent, MissingKeyError, ProviderError, type AgentCall } from "./call";
import type { ModelClient, ModelResponse } from "./client";
import { deleteModelKey, getCredential, keySources, saveEndpoint, saveModelKey } from "./keys";
import { findOwnProject } from "./project";
import { redact, redactDeep } from "./redact";
import { parseSettings } from "./settings-form";
import { getAgentSlots, saveAgentSlot } from "./slots";
import { fileWindow, headTail, searchFile } from "./truncate";

let db: Db;
let call: AgentCall;

const reply = (inputTokens = 100, outputTokens = 50): ModelResponse => ({
  text: "ok",
  toolCalls: [],
  messages: [],
  usage: { inputTokens, outputTokens },
});
const fake = () => vi.fn<ModelClient>(async () => reply());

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
  const [project] = await db.insert(schema.projects)
    .values({ userId: user.id, repository: "a/b", baseBranch: "main", workingBranch: "plenum/x" }).returning();
  const run = await createRun(db, project.id);
  await saveModelKey(db, user.id, "anthropic", "anthropic-key");
  call = {
    userId: user.id, projectId: project.id, runId: run.id, slot: "orchestrator",
    messages: [{ role: "user", content: "hello" }],
  };
});

describe("keys and slots", () => {
  it("stores keys encrypted and reports only their source", async () => {
    const [row] = await db.select().from(schema.modelKeys);
    expect(row.apiKey).not.toContain("anthropic-key");
    expect(await keySources(db, call.userId, { OPENAI_API_KEY: "x" }))
      .toEqual({ anthropic: "yours", openai: "instance", google: null, lumo: null, mistral: null, openrouter: null, "openai-compatible": null, ollama: null, lmstudio: null });
  });

  it("keeps an endpoint's key only for the same host, and defaults to its first model", async () => {
    const save = (baseUrl: string, key: string) =>
      saveEndpoint(db, call.userId, { baseUrl, key, models: ["mine"] });
    const saved = () => getCredential(db, call.userId, "openai-compatible");
    await save("https://a.test/v1", "secret");
    await save("https://a.test/v2", "");
    expect(await saved()).toEqual({ apiKey: "secret", baseUrl: "https://a.test/v2", models: ["mine"] });
    await save("https://b.test/v1", "");
    expect((await saved())?.apiKey).toBe("");
    await deleteModelKey(db, call.userId, "anthropic");
    const [slot] = await getAgentSlots(db, call.projectId, call.userId);
    expect(slot).toMatchObject({ provider: "openai-compatible", model: "mine" });
  });

  it("has four slots, with a cheaper default for Scout", async () => {
    const slots = await getAgentSlots(db, call.projectId, call.userId);
    expect(slots.map((s) => s.slot)).toEqual(["orchestrator", "scout", "builder", "reviewer"]);
    expect(slots[1].model).not.toBe(slots[0].model);
  });

  it("fails only the agent whose key is missing", async () => {
    await saveAgentSlot(db, call.projectId, { slot: "scout", name: "Finder", provider: "openai", model: "m" });
    const client = fake();
    await expect(callAgent(db, { ...call, slot: "scout" }, client)).rejects.toThrow(MissingKeyError);
    expect(client).not.toHaveBeenCalled();
    await expect(callAgent(db, call, client)).resolves.toMatchObject({ text: "ok" });
  });
});

describe("project settings", () => {
  it("is only reachable by the owner", async () => {
    expect(await findOwnProject(db, call.projectId, call.userId)).not.toBeNull();
    expect(await findOwnProject(db, call.projectId, crypto.randomUUID())).toBeNull();
    expect(await findOwnProject(db, "not-an-id", call.userId)).toBeNull();
  });

  it("rejects an unknown provider or a negative limit", () => {
    const form = new FormData();
    for (const slot of ["orchestrator", "scout", "builder", "reviewer"]) {
      form.set(`${slot}.name`, slot);
      form.set(`${slot}.provider`, "openai");
      form.set(`${slot}.model`, "m");
    }
    for (const name of ["runTokens", "projectTokens", "maxSteps", "maxSubagentCalls", "ciRepairAttempts"]) {
      form.set(name, "5");
    }
    expect(parseSettings(form)?.limits).toMatchObject({ runTokens: 5, runUsd: null });
    form.set("maxSteps", "-1");
    expect(parseSettings(form)).toBeNull();
    form.set("maxSteps", "1");
    form.set("scout.provider", "other");
    expect(parseSettings(form)).toBeNull();
  });
});

describe("usage and budgets", () => {
  it("records reported tokens and estimated cost per agent", async () => {
    await callAgent(db, call, fake());
    const [row] = await db.select().from(schema.modelUsage);
    expect(row).toMatchObject({ slot: "orchestrator", inputTokens: 100, outputTokens: 50 });
    expect(row.costUsd).toBeCloseTo((100 * 2 + 50 * 10) / 1e6);
  });

  it.each([
    ["run token budget", { runTokens: 100 }],
    ["project token budget", { projectTokens: 100 }],
    ["run cost budget", { runUsd: 0.000001 }],
    ["project cost budget", { projectUsd: 0.000001 }],
    ["model step limit", { maxSteps: 0 }],
  ])("stops before the call at the %s", async (limit, change) => {
    await saveLimits(db, call.projectId, { ...DEFAULT_LIMITS, ...change });
    const client = fake();
    await expect(callAgent(db, call, client)).rejects.toMatchObject({ name: "BudgetError", limit });
    expect(client).not.toHaveBeenCalled();
  });

  it.each([
    ["monthly cost cap", { monthlyUsd: 0.000001, monthlyTokens: null }],
    ["monthly token cap", { monthlyUsd: null, monthlyTokens: 100 }],
  ])("stops before the call at the %s", async (limit, caps) => {
    await saveAccountLimits(db, call.userId, caps);
    const client = fake();
    await expect(callAgent(db, call, client)).rejects.toMatchObject({ name: "BudgetError", limit });
    expect(client).not.toHaveBeenCalled();
  });

  it("counts other and deleted projects toward the monthly cap, but not earlier months", async () => {
    const row = {
      userId: call.userId, projectId: crypto.randomUUID(), repository: "a/gone", runId: crypto.randomUUID(),
      slot: "scout" as const, provider: "openai-compatible", model: "local", inputTokens: 50_000,
      outputTokens: 0, costUsd: null,
    };
    await db.insert(schema.modelUsage).values({ ...row, createdAt: new Date("2020-01-31T23:59:59Z") });
    await saveAccountLimits(db, call.userId, { monthlyUsd: null, monthlyTokens: 40_000 });
    await expect(callAgent(db, call, fake())).resolves.toBeDefined();
    await db.insert(schema.modelUsage).values(row);
    await expect(callAgent(db, call, fake())).rejects.toMatchObject({ limit: "monthly token cap" });
  });

  it("continues once the budget is raised", async () => {
    await saveLimits(db, call.projectId, { ...DEFAULT_LIMITS, maxSteps: 1 });
    await callAgent(db, call, fake());
    await expect(callAgent(db, call, fake())).rejects.toThrow(BudgetError);
    await saveLimits(db, call.projectId, { ...DEFAULT_LIMITS, maxSteps: 2 });
    await expect(callAgent(db, call, fake())).resolves.toBeDefined();
  });

  it("does not let concurrent calls share the remaining budget", async () => {
    await saveLimits(db, call.projectId, { ...DEFAULT_LIMITS, runTokens: 9_000 });
    const results = await Promise.allSettled([callAgent(db, call, fake()), callAgent(db, call, fake())]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  it("limits sub-agent calls", async () => {
    await saveLimits(db, call.projectId, { ...DEFAULT_LIMITS, maxSubagentCalls: 1 });
    await countSubagentCall(db, call.runId);
    await expect(countSubagentCall(db, call.runId)).rejects.toThrow("sub-agent call limit");
  });

  it("keeps the estimate of a stopped call", async () => {
    const stop = new AbortController();
    const client: ModelClient = async () => {
      stop.abort();
      throw stop.signal.reason;
    };
    await expect(callAgent(db, { ...call, abortSignal: stop.signal }, client)).rejects.toThrow();
    expect((await usageTotals(db, "runId", call.runId)).calls).toBe(1);
  });
});

describe("provider errors", () => {
  const failing = () => vi.fn<ModelClient>().mockRejectedValueOnce(new Error("overloaded")).mockResolvedValue(reply());

  it("retries once on another configured model and reports both", async () => {
    const client = failing();
    const onRetry = vi.fn();
    const result = await callAgent(db, { ...call, onRetry }, client);
    expect(result.target.model).toBe("claude-haiku-5-5");
    expect(onRetry.mock.calls[0][0].message).toContain("claude-sonnet-5-6");
    expect((await usageTotals(db, "runId", call.runId)).calls).toBe(1);
  });

  it("stops with the provider error when no other model is configured", async () => {
    for (const slot of ["orchestrator", "scout", "builder", "reviewer"] as const) {
      await saveAgentSlot(db, call.projectId, { slot, name: slot, provider: "anthropic", model: "only" });
    }
    const client = failing();
    await expect(callAgent(db, call, client)).rejects.toThrow(ProviderError);
    expect(client).toHaveBeenCalledTimes(1);
  });

  it("includes the status and the upstream reason, redacted", () => {
    const cause = new APICallError({
      message: "Provider returned error",
      url: "https://openrouter.ai/api/v1/chat/completions",
      requestBodyValues: {},
      statusCode: 429,
      responseBody: JSON.stringify({
        error: { metadata: { provider_name: "Acme", raw: `rate-limited, key sk-${"a".repeat(30)}` } },
      }),
    });
    const retried = new RetryError({ message: "Failed after 3 attempts.", reason: "maxRetriesExceeded", errors: [cause] });
    expect(new ProviderError({ provider: "openrouter", model: "m" }, retried).message).toBe(
      "openrouter/m failed: Failed after 3 attempts. (HTTP 429, Acme): rate-limited, key [redacted]",
    );
  });
});

describe("redaction", () => {
  it.each([
    "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
    "sk-ant-api03-abcdefghijklmnopqrstuvwxyz",
    "-----BEGIN RSA PRIVATE KEY-----\nMIIEsecretbody\n-----END RSA PRIVATE KEY-----",
    "postgres://plenum:s3cretpw@db:5432/plenum",
    "POSTGRES_PASSWORD=s3cretpw",
    'const apiKey = "s3cretpw";',
    "Authorization: Bearer s3cretpw123",
    "  password: s3cretpw",
  ])("redacts %s", (input) => {
    expect(redact(input)).toContain("[redacted]");
    expect(redact(input)).not.toMatch(/s3cretpw|abcdefghij|secretbody/);
  });

  it.each([
    "const token = await getToken();",
    "password: string;",
    "MAX_TOKENS=4000",
    "DATABASE_URL=postgres://plenum:${POSTGRES_PASSWORD}@postgres/plenum",
  ])("leaves code alone: %s", (input) => expect(redact(input)).toBe(input));

  it("redacts secret-named fields in structured output", () => {
    expect(redactDeep({ password: "plain" })).toEqual({ password: "[redacted]" });
  });

  it("never sends a secret to the model", async () => {
    const client = fake();
    const secret = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
    await callAgent(db, {
      ...call,
      instructions: `repo ${secret}`,
      messages: [{
        role: "tool",
        content: [{ type: "tool-result", toolCallId: "1", toolName: "shell", output: { type: "text", value: secret } }],
      }],
    }, client);
    expect(JSON.stringify(client.mock.calls[0][2])).not.toContain(secret);
  });
});

describe("truncation", () => {
  const text = Array.from({ length: 500 }, (_, i) => `line ${i + 1}`).join("\n");

  it("returns a line window, matches with context, and head and tail", () => {
    expect(fileWindow(text, 10, 2)).toBe("10: line 10\n11: line 11\n[2 of 500 lines shown]");
    expect(searchFile("a.ts", text, /line 250$/g, 1)).toBe("a.ts-249-line 249\na.ts:250:line 250\na.ts-251-line 251");
    const cut = headTail(text, 100);
    expect(cut.startsWith("line 1\n")).toBe(true);
    expect(cut.endsWith("line 500")).toBe(true);
    expect(cut).toContain("characters dropped");
  });
});
