/** What the self-check and the cleanup keep, as a file beside the backups. */
import { inDirectory, readJson, writeJson } from "@/lib/backups";

import type { Check } from "./health";

export type Maintenance = {
  /** Cleanup starts below this much free disk. 0 turns it off. */
  minFreeGb: number;
  /** Newest first. */
  log: { at: string; what: string }[];
  selfCheck?: { build: string; version: string; at: string; checks: Check[] };
};

export const getMaintenance = async (): Promise<Maintenance> =>
  ({ minFreeGb: 5, log: [], ...await readJson<Maintenance>(inDirectory("maintenance.json")) });

// One write at a time, so that the check and the cleanup do not overwrite each other.
let last: Promise<unknown> = Promise.resolve();

export function saveMaintenance(change: Partial<Maintenance> | ((now: Maintenance) => Partial<Maintenance>)) {
  const next = last.then(async () => {
    const now = await getMaintenance();
    await writeJson(inDirectory("maintenance.json"), { ...now, ...(typeof change === "function" ? change(now) : change) });
  });
  last = next.catch(() => {});
  return next;
}
