/** Holds a run's changes against the project's definition of done. */
import { redact } from "@/lib/agents/redact";
import { headTail } from "@/lib/agents/truncate";
import { GIT, run } from "@/lib/changes";
import { runTests, type TestRun } from "@/lib/runs/proof";
import { projectEnv } from "@/lib/variables";

import { weakenedTests, type DoneRules } from "./rules";

const TIMEOUT_SECONDS = 600;

export class NotDoneError extends Error {
  constructor(reason: string) {
    super(`Not done. ${reason}`);
    this.name = "NotDoneError";
  }
}

/** Tests deleted or skipped between two commits. */
export async function weakened(sandbox: TestRun["sandbox"], workspace: string, from: string, to: string) {
  const diff = async (...args: string[]) => (await run(sandbox, workspace, [
    ...GIT, "-c", "core.quotePath=false", "diff", "--no-ext-diff", "--no-textconv", "-M", ...args, from, to, "--",
  ])).stdout.toString();
  const deleted = (await diff("--diff-filter=D", "--name-only", "-z")).split("\0").filter(Boolean);
  return weakenedTests(deleted, await diff("-U0"));
}

export type Verdict = {
  /** What the agents can fix. Empty when every rule is met. */
  failures: string[];
  /** Rules that cannot be checked as the project is set up. */
  unchecked: string[];
  tests?: Awaited<ReturnType<typeof runTests>>;
};

export async function checkDone(
  context: TestRun, rules: DoneRules, changed: string[], checkpoint: { before: string; after?: string },
): Promise<Verdict> {
  const { db, sandbox, projectId, workspace, signal } = context;
  const failures: string[] = [];
  const unchecked: string[] = [];
  for (const file of rules.files ?? []) {
    if (!changed.some((path) => path === file || path.endsWith(`/${file}`))) failures.push(`${file} was not updated.`);
  }
  if (rules.commands?.length) {
    const secrets = await projectEnv(db, projectId);
    for (const command of rules.commands) {
      signal.throwIfAborted();
      const result = await sandbox.exec(workspace, ["sh", "-c", command], {
        signal, env: secrets.env, timeoutSeconds: TIMEOUT_SECONDS,
      });
      if (result.exitCode === 0) continue;
      const output = headTail(redact(secrets.scrub(`${result.stdout}${result.stderr}`)), 2_000);
      failures.push(`\`${redact(secrets.scrub(command))}\` failed:\n${output}`);
    }
  }
  let tests: Verdict["tests"];
  if (rules.tests) {
    // After the other commands, so that what is tested is what is left.
    tests = await runTests(context);
    signal.throwIfAborted();
    if (!tests) unchecked.push("The tests must pass, but the project has no test command.");
    else if (!tests.passed) failures.push(`The tests failed (\`${tests.command}\`):\n${tests.output}`);
    if (checkpoint.after) failures.push(...await weakened(sandbox, workspace, checkpoint.before, checkpoint.after));
  }
  return { failures, unchecked, tests };
}
