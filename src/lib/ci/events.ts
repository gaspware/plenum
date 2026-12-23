/** Turns a GitHub webhook payload into rows: a failure to repair or show, or a pass that closes one. */
import { and, eq } from "drizzle-orm";

import type { Db } from "@/db";
import { agentCommits, ciFailures, projects, workspaces } from "@/db/schema";
import type { ForgeId } from "@/lib/forges/config";
import { FAILED_CONCLUSIONS } from "@/lib/github-app";

export type CiResult = {
  /** Left out for GitHub. */
  forge?: ForgeId;
  repository: string;
  sha: string;
  /** Branches GitHub names for the commit; may be empty. */
  branches: string[];
  check: string;
  conclusion: string;
  detail: string;
};

type Check = {
  head_sha: string; head_branch?: string | null; conclusion: string | null; name?: string;
  app?: { name: string }; check_suite?: { head_branch: string | null }; output?: { title: string | null };
};
type Payload = {
  action?: string; repository?: { full_name: string };
  check_suite?: Check; check_run?: Check; workflow_run?: Check;
  sha?: string; state?: string; context?: string; description?: string | null; branches?: { name: string }[];
};

/** Null for events that report no finished result. */
export function parseCiEvent(event: string, payload: Payload): CiResult | null {
  const repository = payload.repository?.full_name;
  if (!repository) return null;
  if (event === "status") {
    const { sha, state, context, description, branches } = payload;
    if (!sha || !state || state === "pending") return null;
    return {
      repository, sha, branches: branches?.map((b) => b.name) ?? [], check: context ?? "status",
      conclusion: state === "error" ? "failure" : state, detail: description ?? "",
    };
  }
  const check = event === "check_suite" ? payload.check_suite
    : event === "check_run" ? payload.check_run
    : event === "workflow_run" ? payload.workflow_run
    : undefined;
  if (payload.action !== "completed" || !check?.conclusion) return null;
  const branch = check.head_branch ?? check.check_suite?.head_branch;
  return {
    repository, sha: check.head_sha, branches: branch ? [branch] : [],
    check: check.name ?? check.app?.name ?? event, conclusion: check.conclusion, detail: check.output?.title ?? "",
  };
}

/** Returns the projects that now have a repair waiting. */
export async function recordCiResult(db: Db, result: CiResult) {
  const { sha, branches, check, conclusion, detail } = result;
  const failed = FAILED_CONCLUSIONS.includes(conclusion);
  if (!failed && conclusion !== "success") return [];
  const waiting: string[] = [];
  const matching = and(eq(projects.repository, result.repository), eq(projects.forge, result.forge ?? "github"));
  for (const project of await db.select().from(projects).where(matching)) {
    if (!failed) {
      await db.update(ciFailures).set({ status: "passed" })
        .where(and(eq(ciFailures.projectId, project.id), eq(ciFailures.repairSha, sha)));
      continue;
    }
    // Every checkout of the project has a branch of its own.
    const checkouts = [
      { workspaceId: null, branch: project.workingBranch },
      ...(await db.select({ workspaceId: workspaces.id, branch: workspaces.branch }).from(workspaces)
        .where(eq(workspaces.projectId, project.id))),
    ];
    const named = checkouts.find((c) => branches.includes(c.branch));
    if (branches.length > 0 && !named) continue;
    const commits = await db.select().from(agentCommits)
      .where(and(eq(agentCommits.projectId, project.id), eq(agentCommits.sha, sha)));
    // A new branch holds the same commit as the one it started from until something changes.
    const checkout = named ?? checkouts.find((c) => commits.some((commit) => commit.branch === c.branch));
    // Someone else's commit is shown only when GitHub says it is on this branch.
    if (!checkout) continue;
    const commit = commits.find((c) => c.branch === checkout.branch);
    const status = !commit ? "external" : project.autoRepair ? "pending" : "off";
    const [row] = await db.insert(ciFailures)
      .values({ projectId: project.id, workspaceId: checkout.workspaceId, sha, check, conclusion, detail: detail.slice(0, 1_000), status })
      .onConflictDoNothing().returning();
    if (row?.status === "pending") waiting.push(project.id);
  }
  return waiting;
}
