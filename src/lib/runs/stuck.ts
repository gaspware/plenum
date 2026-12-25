/** Notices an agent going round in circles, so that the run pauses and asks instead of spending more. */
import { msg } from "@/lib/i18n";

/** The same call with the same result this often, among this many of the latest calls. */
const REPEATS = 4;
const WINDOW = 16;
const EDITS = new Set(["edit", "write"]);

export class StuckError extends Error {
  constructor(tool: string) {
    super(msg(`The agent seems stuck: it called "${tool}" ${REPEATS} times with the same result. The run is paused. Reply with what to try instead.`));
    this.name = "StuckError";
  }
}

/** One per agent. Returns true for the call that shows it is stuck. */
export function stuckDetector() {
  let recent: string[] = [];
  const changes = new Set<string>();
  return (tool: string, input: unknown, ok: boolean, output: string) => {
    // A helper's report names a new thread each time, so the task alone tells a repeat.
    const call = JSON.stringify(tool === "delegate" ? [tool, input] : [tool, input, ok, output]);
    // A change not made before is progress: running the tests again after it is no repeat.
    if (ok && EDITS.has(tool) && !changes.has(call)) {
      changes.add(call);
      recent = [];
    }
    recent = [...recent, call].slice(-WINDOW);
    return recent.filter((earlier) => earlier === call).length >= REPEATS;
  };
}
