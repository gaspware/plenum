/** Runs a task now and then on an interval, for anything that happens on a schedule. */
const shared = globalThis as { plenumTickers?: Set<string> };

/**
 * One ticker per name in this process, and a tick never overlaps the one before it. The task decides
 * what is due from stored times, so that a restart neither loses nor repeats work.
 */
export function every(name: string, ms: number, task: () => Promise<unknown>) {
  const started = (shared.plenumTickers ??= new Set());
  if (started.has(name)) return;
  started.add(name);
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await task();
    } catch (error) {
      console.error(`Scheduled ${name} failed:`, error instanceof Error ? error.message : error);
    } finally {
      busy = false;
    }
  };
  setInterval(tick, ms).unref();
  void tick();
}
