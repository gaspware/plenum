/** Proof of work: what a finished run can show for itself, in the chat and in its pull request. */
import { and, desc, eq, gte, isNull, sql } from "drizzle-orm";

import type { Db } from "@/db";
import { conversations, modelUsage, projects, runEvents, runs } from "@/db/schema";
import { redact } from "@/lib/agents/redact";
import { headTail } from "@/lib/agents/truncate";
import { onPhpVersions, testVersions } from "@/lib/environment/catalog";
import { projectEnv } from "@/lib/variables";

import { emit, type Proof, type RunEvent } from "./events";
import { proofCost } from "./proof-cost";
import type { Workspace } from "./tools";

const TEST_TIMEOUT_SECONDS = 600;

export type TestRun = {
  db: Db; sandbox: Workspace; projectId: string; workspace: string; runId: string; conversationId: string; signal: AbortSignal;
};

/** Runs the project's test command after changes, and stores the proof. A failure here never fails the run. */
export async function recordProof(
  run: TestRun, files: number,
  /** What the done rules already ran and took. */
  known: Pick<Proof, "tests" | "compared"> = {},
) {
  const { db, runId, conversationId } = run;
  try {
    const [started] = await db.select({ at: runs.createdAt }).from(runs).where(eq(runs.id, runId));
    const events = await db.select({ payload: runEvents.payload }).from(runEvents).where(and(
      eq(runEvents.conversationId, conversationId), eq(runEvents.type, "screenshot"), gte(runEvents.createdAt, started.at),
    )).orderBy(runEvents.id);
    const screenshots = events.map((e) => e.payload as Extract<RunEvent, { type: "screenshot" }>)
      .map(({ imageId, path, screen }) => ({ imageId, path, screen })).slice(-4);
    if (!files && !screenshots.length) return;
    const tests = known.tests ?? (files ? await runTests(run) : undefined);
    const tokens = sql<number>`coalesce(sum(${modelUsage.inputTokens} + ${modelUsage.outputTokens}), 0)`.mapWith(Number);
    const [usage] = await db.select({
      tokens,
      costUsd: sql<number>`coalesce(sum(${modelUsage.costUsd}), 0)`.mapWith(Number),
      unpricedTokens: sql<number>`coalesce(sum(${modelUsage.inputTokens} + ${modelUsage.outputTokens})
        filter (where ${modelUsage.costUsd} is null), 0)`.mapWith(Number),
    }).from(modelUsage).where(eq(modelUsage.runId, runId));
    await emit(db, conversationId, { type: "proof", runId, tests, screenshots, files, compared: known.compared, ...usage });
  } catch (error) {
    console.error("Could not record the proof of work:", (error as Error).message);
  }
}

export async function runTests({ db, sandbox, projectId, workspace, signal }: TestRun): Promise<Proof["tests"]> {
  const [project] = await db.select({
    command: projects.testCommand, phpVersions: projects.phpVersions, sandboxImage: projects.sandboxImage,
  }).from(projects).where(eq(projects.id, projectId));
  if (!project?.command || signal.aborted) return undefined;
  const secrets = await projectEnv(db, projectId);
  const clean = (text: string) => redact(secrets.scrub(text));
  const from = Date.now();
  const versions = testVersions(project);
  // Each version is a command of its own, so each has the whole time limit.
  const commands = versions.length ? versions.map((v) => onPhpVersions(project.command!, [v])) : [project.command];
  const command = clean(versions.length ? `${project.command} (PHP ${versions.join(", ")})` : project.command);
  const outputs: string[] = [];
  let passed = true;
  for (const each of commands) {
    try {
      const { exitCode, stdout, stderr } = await sandbox.exec(workspace, ["sh", "-c", each], {
        signal, env: secrets.env, timeoutSeconds: TEST_TIMEOUT_SECONDS,
      });
      passed &&= exitCode === 0;
      outputs.push(`${stdout}${stderr}`);
    } catch (error) {
      // Stopped by the user: there is no result to claim either way.
      if (signal.aborted) return undefined;
      passed = false;
      outputs.push((error as Error).message);
    }
  }
  return {
    command, passed, seconds: Math.round((Date.now() - from) / 1000),
    // Every version keeps a share, so that an early failure is not cut away.
    output: outputs.map((text) => headTail(clean(text), Math.floor(2_000 / outputs.length))).join("\n"),
  };
}

/** No test output and no images: a pull request can be public, and the screenshots are private. */
export function proofMarkdown(proof: Proof, at: Date) {
  const { tests, screenshots } = proof;
  const command = tests?.command.replace(/[`\r\n]+/g, " ");
  const pages = screenshots.map((s) => `\`${s.path.replace(/[`\s]+/g, "")}\`${s.screen === "phone" ? " (phone)" : ""}`);
  return [
    "## Proof of work",
    `Plenum's latest run on this branch, ${at.toISOString().slice(0, 16).replace("T", " ")} UTC:`,
    "",
    tests ? `- Tests: ${tests.passed ? "✅ passed" : "❌ failed"} (\`${command}\`, ${tests.seconds} s)` : "- Tests: not run",
    ...(pages.length ? [`- Screenshots taken in Plenum: ${pages.join(", ")}`] : []),
    `- Cost: ${proofCost(proof)}`,
  ].join("\n");
}

/** The section for a pull request from this checkout, or nothing. */
export async function proofSection(db: Db, project: { id: string; workspace?: string }) {
  const [latest] = await db.select({ payload: runEvents.payload, at: runEvents.createdAt }).from(runEvents)
    .innerJoin(conversations, eq(runEvents.conversationId, conversations.id))
    .where(and(
      eq(runEvents.type, "proof"), eq(conversations.projectId, project.id),
      (project.workspace ?? project.id) === project.id ? isNull(conversations.workspaceId) : eq(conversations.workspaceId, project.workspace!),
    ))
    .orderBy(desc(runEvents.id)).limit(1);
  return latest ? proofMarkdown(latest.payload as Proof, latest.at) : "";
}
