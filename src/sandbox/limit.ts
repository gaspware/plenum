/** Which running sandboxes may be stopped to save memory. In memory: the app runs as a single instance. */
type State = { lastUsed: Map<string, number>; uses: Map<string, number>; signals?: Map<string, AbortSignal> };

// On globalThis: route bundles can each load their own copy of this module.
const shared = globalThis as { plenumSandboxUse?: State };
const state: State = (shared.plenumSandboxUse ??= { lastUsed: new Map(), uses: new Map() });
const { lastUsed, uses } = state;
const signals = (state.signals ??= new Map());

/** The abort signal of the task using this checkout, if one is. */
export const runSignal = (id: string) => signals.get(id.toLowerCase());

export class SandboxLimitError extends Error {
  constructor(max: number) {
    super(`All ${max} sandboxes are busy. Wait for a task to finish, or stop one.`);
    this.name = "SandboxLimitError";
  }
}

export const touch = (id: string) => void lastUsed.set(id.toLowerCase(), Date.now());

/** Marks a sandbox busy, so it is not stopped, until the returned function is called. */
export function markBusy(id: string, signal?: AbortSignal) {
  const key = id.toLowerCase();
  if (signal) signals.set(key, signal);
  uses.set(key, (uses.get(key) ?? 0) + 1);
  touch(key);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (signal && signals.get(key) === signal) signals.delete(key);
    touch(key);
    const left = (uses.get(key) ?? 1) - 1;
    if (left) uses.set(key, left);
    else uses.delete(key);
  };
}

/** The least recently used sandboxes to stop so that one more fits under `max`. */
export function toStop(running: string[], max: number) {
  const excess = running.length - max + 1;
  if (excess <= 0) return [];
  const free = running.filter((id) => !uses.has(id)).sort((a, b) => (lastUsed.get(a) ?? 0) - (lastUsed.get(b) ?? 0));
  if (free.length < excess) throw new SandboxLimitError(max);
  return free.slice(0, excess);
}

/** Unused for `ms`. One seen for the first time, as after a restart, starts its time now. */
export function idle(running: string[], ms: number, now = Date.now()) {
  return running.filter((id) => {
    if (uses.has(id)) return false;
    const last = lastUsed.get(id);
    if (last === undefined) lastUsed.set(id, now);
    return last !== undefined && now - last >= ms;
  });
}
