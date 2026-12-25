/** What a schedule may hold. Safe to import in the browser. */
import { isTime, isTimeZone } from "@/lib/schedule/time";
import { msg } from "@/lib/i18n";

export const MAX_SCHEDULES = 20;
export const MAX_NAME = 80;
export const MAX_PROMPT = 4_000;
export const DEFAULT_TOKENS = 200_000;

export type ScheduleInput = {
  name: string; prompt: string; days: number[]; time: string; timeZone: string;
  openPullRequest: boolean; testsOnly: boolean; updatesPackages?: boolean; maxTokens: number; maxUsd: number | null;
};

export type RunStatus =
  "pending" | "running" | "opened" | "changes" | "unchanged" | "skipped" | "failed" | "stopped";

export const STATUS_LABELS: Record<RunStatus, string> = {
  pending: "Waiting to start",
  running: "Running",
  opened: "Pull request opened",
  changes: "Changes to review",
  unchanged: "Nothing to change",
  skipped: "Skipped",
  failed: "Failed",
  stopped: "Stopped",
};

export const WRITE_TESTS = {
  label: msg("Write missing tests"),
  name: "Write missing tests",
  prompt: "Find important code that no test covers, using the project's coverage tool if it has one. Add tests " +
    "for it in the style of the existing tests, and run them. Change test files only. Never delete or skip a test. " +
    "If a test shows a bug, leave the test out and describe the bug in your answer.",
  testsOnly: true,
};

export const TEMPLATES: { label: string; name: string; prompt: string; testsOnly?: boolean; updatesPackages?: boolean }[] = [
  WRITE_TESTS,
  {
    label: msg("Update dependencies"),
    name: "Update dependencies",
    updatesPackages: true,
    prompt: "Update the project's dependencies to their latest compatible versions. Keep major upgrades out. " +
      "Run the tests afterwards and fix what the updates broke. List what changed.",
  },
  {
    label: msg("Fix failing tests"),
    name: "Fix failing tests",
    prompt: "Run the tests. If any fail, fix the cause in the code. Do not skip or disable tests. " +
      "If they all pass, change nothing.",
  },
];

/** The input as it will be stored, or a message saying what is wrong. */
export function parseSchedule(body: unknown): ScheduleInput | string {
  const b = (body ?? {}) as Record<string, unknown>;
  const name = typeof b.name === "string" ? b.name.trim() : "";
  const prompt = typeof b.prompt === "string" ? b.prompt.trim() : "";
  if (!name || name.length > MAX_NAME) return `Give the schedule a name of up to ${MAX_NAME} characters.`;
  if (!prompt || prompt.length > MAX_PROMPT) return `Write what to do, in up to ${MAX_PROMPT} characters.`;
  const days = Array.isArray(b.days) ? [...new Set(b.days)].sort() : [];
  if (!days.length || !days.every((d) => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6)) {
    return "Pick at least one day.";
  }
  if (typeof b.time !== "string" || !isTime(b.time)) return "Pick a time.";
  if (typeof b.timeZone !== "string" || !isTimeZone(b.timeZone)) return "Pick a time zone.";
  const maxTokens = Number(b.maxTokens);
  if (!Number.isInteger(maxTokens) || maxTokens < 1_000 || maxTokens > 100_000_000) {
    return "Set a token limit between 1,000 and 100,000,000 for each run.";
  }
  const maxUsd = b.maxUsd === null || b.maxUsd === undefined || b.maxUsd === "" ? null : Number(b.maxUsd);
  if (maxUsd !== null && !(maxUsd > 0 && maxUsd <= 10_000)) return "The cost limit must be more than $0, or left empty.";
  return {
    name, prompt, days: days as number[], time: b.time, timeZone: b.timeZone,
    openPullRequest: b.openPullRequest === true, testsOnly: b.testsOnly === true, updatesPackages: b.updatesPackages === true, maxTokens, maxUsd,
  };
}
