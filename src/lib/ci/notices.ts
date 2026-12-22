/** Which change in the CI failures is worth a notice. Safe to import in the browser. */
import type { listFailures } from "./failures";

export type Failure = Awaited<ReturnType<typeof listFailures>>[number];

const ENDED: Partial<Record<Failure["status"], string>> = {
  pushed: "CI repair finished and pushed a fix",
  failed: "CI repair failed",
  stopped: "CI repair stopped",
  limit: "CI repair stopped at its attempt limit",
};

/** `before` is null on the first load, which announces nothing. */
export function repairNotice(before: Failure[] | null, after: Failure[]) {
  if (!before) return "";
  const known = new Map(before.map((f) => [f.id, f.status]));
  const ended = after.find((f) => ENDED[f.status] && known.get(f.id) !== f.status);
  return ended ? `${ENDED[ended.status]}: ${ended.check}.` : "";
}
