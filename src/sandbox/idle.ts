import { Sandboxes } from "@/sandbox";

import { ClaudeSandboxes } from "./claude";

const EVERY_MS = 60_000;
const started = globalThis as { plenumIdleStop?: boolean };

/** Frees the memory of sandboxes nothing is using. */
export function startIdleStop() {
  if (started.plenumIdleStop) return;
  started.plenumIdleStop = true;
  const sandboxes = new Sandboxes();
  const claude = new ClaudeSandboxes();
  setInterval(() => {
    for (const each of [sandboxes, claude]) {
      void each.stopIdle().catch((e: Error) => console.error("Could not stop idle sandboxes:", e.message));
    }
  }, EVERY_MS).unref();
}
