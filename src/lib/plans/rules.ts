import { msg } from "@/lib/i18n";
/** What a plan is. Safe to import in the browser. */
export const PLAN_STATUSES = [msg("draft"), msg("approved"), msg("building"), msg("done"), msg("dropped")] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];

export type Plan = {
  id: string;
  conversationId: string | null;
  title: string;
  content: string;
  status: PlanStatus;
  /** Numbers of the steps that are finished. */
  doneSteps: number[];
  createdAt: string;
  builtAt: string | null;
};

export const MAX_PLAN_CHARS = 20_000;
export const MAX_PLAN_TITLE = 120;

/** The numbered items under the Steps heading. */
export function planSteps(content: string) {
  const section = /^#{1,3}\s*Steps\b.*$([\s\S]*?)(?=^#{1,3}\s|(?![\s\S]))/im.exec(content)?.[1] ?? "";
  return [...section.matchAll(/^(\d+)[.)]\s+(.+)$/gm)].map((m) => ({ number: Number(m[1]), text: m[2].trim() }));
}

export const CODE_LEFT_OUT = "[code left out: a plan holds none]";

/** Drops fenced code, also a block still being written. */
export const withoutCode = (text: string) =>
  text.replace(/^[ \t]*(```|~~~)[\s\S]*?(^[ \t]*\1[^\n]*$|(?![\s\S]))/gm, CODE_LEFT_OUT);

/** Why a plan cannot be saved by an agent, or undefined. */
export function planProblem(title: string, content: string) {
  if (!title.trim() || !content.trim()) return "A plan needs a title and content.";
  if (content.length > MAX_PLAN_CHARS) return `A plan may be at most ${MAX_PLAN_CHARS} characters. Shorten it.`;
  if (/^\s*(```|~~~)/m.test(content)) return "A plan holds no code blocks. Describe the steps in words and save it again.";
}

/** What building a plan is likely to cost, as a low and a high figure. */
export type Estimate = {
  /** Earlier builds it is based on; 0 for a rough guess. */
  builds: number;
  tokens: [number, number];
  /** Null when a model has no known price. */
  usd: [number, number] | null;
  /** The high figure is above the run's budget. */
  overBudget: boolean;
};
