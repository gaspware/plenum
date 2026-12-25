/** The project's checks, run in the sandbox of the checkout whose branch has the pull request. */
import { eq } from "drizzle-orm";

import type { Db } from "@/db";
import { projects } from "@/db/schema";
import { getUserToken } from "@/lib/auth/tokens";
import { hubFor, withForge } from "@/lib/forges";
import { findForgeAccount } from "@/lib/forges/accounts";
import { isOtherForge } from "@/lib/forges/config";
import { github } from "@/lib/github";
import { launchPreview, previewStatus, stopPreview } from "@/lib/preview/process";
import { projectEnv } from "@/lib/variables";
import type { Sandboxes } from "@/sandbox";
import { WORKSPACE } from "@/sandbox/paths";

import { findRiskyPackages, findWeakCode } from "@/lib/security/scan";
import { advisories, findSecrets, markdown, withReport, type Page, type Report } from "./report";
import { anyCheck, type QualityChecks } from "./rules";

export type Checked = {
  id: string; workspace?: string; userId: string; repository: string; forge?: string; baseBranch: string;
};

async function measurePage(db: Db, sandbox: Sandboxes, checkout: string, project: typeof projects.$inferSelect): Promise<Page | string> {
  const { previewCommand: command, previewPort: port } = project;
  if (!command || !port) return "set the preview command and port first.";
  let started = false;
  try {
    let { state } = await previewStatus(sandbox, checkout, port);
    if (state === "stopped" || state === "exited") {
      await launchPreview(sandbox, checkout, command, port, (await projectEnv(db, project.id)).env);
      started = true;
    }
    for (let i = 0; i < 60 && state !== "running"; i++) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      ({ state } = await previewStatus(sandbox, checkout, port));
      if (state === "exited") break;
    }
    if (state !== "running") return "the preview did not start.";
    const path = (project.qualityChecks.path ?? "/").replace(/^\/*/, "/");
    const result = await sandbox.exec(
      checkout,
      ["node", "/usr/local/lib/plenum/browser.mjs", JSON.stringify({ action: "audit", url: `http://127.0.0.1:${port}${path}` })],
      // A browser of its own, so that the agents' open page is left alone.
      { env: ["PLENUM_BROWSER_DIR=/tmp/plenum-quality"], timeoutSeconds: 90 },
    );
    const reply = JSON.parse(result.stdout.toString() || "{}");
    return reply.ok ? reply : reply.error ?? "the browser did not answer.";
  } finally {
    if (started) await stopPreview(sandbox, checkout);
  }
}

async function checkSecurity(sandbox: Sandboxes, checkout: string, base: string) {
  const sh = (script: string, ...args: string[]) =>
    sandbox.exec(checkout, ["sh", "-c", script, WORKSPACE, ...args], { timeoutSeconds: 120 });
  const problems: string[] = [];
  const diff = await sh('cd "$0" && git -c core.quotePath=false diff --no-ext-diff --no-textconv -U0 "refs/remotes/origin/$1...HEAD"', base);
  if (diff.exitCode !== 0) problems.push("The changes could not be compared with the base branch.");
  const found: string[] = [];
  for (const [tool, lock, command] of [
    ["npm", "package-lock.json", "npm audit --package-lock-only --ignore-scripts --json"],
    ["composer", "composer.lock", "composer audit --locked --no-plugins --no-scripts --format=json"],
  ] as const) {
    // Both exit with an error when they find something, so the output is what counts.
    const output = (await sh(`cd "$0" && [ -f ${lock} ] || exit 0; ${command}`)).stdout.toString();
    if (!output.trim()) continue;
    const names = advisories(tool, output);
    if (names) found.push(...names);
    else problems.push(`${tool} audit did not finish.`);
  }
  const text = diff.stdout.toString();
  return {
    secrets: findSecrets(text), code: [...findWeakCode(text), ...findRiskyPackages(text)], advisories: found, problems,
  };
}

/** Runs the chosen checks and writes them into the pull request's description. Null when none are chosen. */
export async function checkPullRequest(db: Db, sandbox: Sandboxes, project: Checked, number: number) {
  const [row] = await db.select().from(projects).where(eq(projects.id, project.id));
  const checks: QualityChecks = row?.qualityChecks ?? {};
  if (!row || !anyCheck(checks)) return null;
  const checkout = project.workspace ?? project.id;
  await sandbox.ensure(checkout);
  const report: Report = { speed: checks.speed === true, accessibility: checks.accessibility === true };
  if (report.speed || report.accessibility) report.page = await measurePage(db, sandbox, checkout, row);
  if (checks.security) report.security = await checkSecurity(sandbox, checkout, project.baseBranch);
  const sha = (await sandbox.exec(checkout, ["git", "rev-parse", "HEAD"])).stdout.toString().trim();

  const forge = isOtherForge(project.forge) ? project.forge : undefined;
  const client = withForge({ db, github }, project.forge, project.userId).github;
  const hub = { token: await getUserToken(db, project.userId, client), repository: project.repository };
  const viewer = forge ? (await findForgeAccount(db, project.userId, forge))?.login ?? "" : "";
  const hubs = hubFor(project.forge ?? "github");
  const pull = await hubs.getPull(hub, number, viewer);
  // Scrubbed: a page or a tool could print one of the project's variables.
  const text = (await projectEnv(db, project.id)).scrub(markdown(report, sha));
  await hubs.editItem(hub, number, { body: withReport(pull.body, text) }, true);
  return { text };
}
