import { Sandboxes } from "@/sandbox";

const EVERY_MS = 60_000;
const started = globalThis as { plenumIdleStop?: boolean };

/** Frees the memory of sandboxes nothing is using. */
export function startIdleStop() {
  if (started.plenumIdleStop) return;
  started.plenumIdleStop = true;
  const sandboxes = new Sandboxes();
  setInterval(() => {
    void sandboxes.stopIdle().catch((e: Error) => console.error("Could not stop idle sandboxes:", e.message));
  }, EVERY_MS).unref();
}
