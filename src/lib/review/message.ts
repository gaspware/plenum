import type { ReviewFinding } from "@/db/schema";

/** What the orchestrator is asked to do about the comments. */
export function fixMessage(findings: Pick<ReviewFinding, "path" | "line" | "title" | "detail">[]) {
  const list = findings.map((f) => `- ${f.path}${f.line ? `:${f.line}` : ""}: ${f.title}. ${f.detail}`).join("\n");
  const what = findings.length === 1 ? "this code review comment" : "these code review comments";
  return `Fix ${what} on the uncommitted changes. Check that each is real first, and say so if one is not.\n\n${list}`;
}
