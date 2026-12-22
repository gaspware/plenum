import type { AccountLimits } from "@/lib/agents/budget";

/** Blank means no cap. Returns null if either value is not a number of zero or more. */
export function parseCaps(form: FormData): AccountLimits | null {
  const read = (name: string) => {
    const text = String(form.get(name) ?? "").trim();
    if (!text) return null;
    const value = Number(text);
    return Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER ? value : NaN;
  };
  const monthlyUsd = read("monthlyUsd");
  const tokens = read("monthlyTokens");
  if (Number.isNaN(monthlyUsd) || Number.isNaN(tokens)) return null;
  return { monthlyUsd, monthlyTokens: tokens === null ? null : Math.floor(tokens) };
}
