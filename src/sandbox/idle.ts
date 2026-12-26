import { getDb } from "@/db";
import { testedWorkspaces } from "@/lib/preview/test-links";
import { prepareSpares } from "@/lib/workspaces/spare";
import { Sandboxes } from "@/sandbox";

import { ClaudeSandboxes } from "./claude";
import * as sandboxUse from "./limit";

const EVERY_MS = 60_000;
const started = globalThis as { plenumIdleStop?: boolean };

/** Frees the memory of sandboxes nothing is using. */
export function startIdleStop() {
  if (started.plenumIdleStop) return;
  started.plenumIdleStop = true;
  const sandboxes = new Sandboxes();
  const claude = new ClaudeSandboxes();
  setInterval(() => void stopIdle(), EVERY_MS).unref();

  async function stopIdle() {
    void prepareSpares(getDb()).catch((e: Error) => console.error("Could not prepare a checkout:", e.message));
    // An app behind a test link counts as used.
    await testedWorkspaces(getDb()).then((all) => all.forEach((id) => sandboxUse.touch(id)))
      .catch((e: Error) => console.error("Could not read the test links:", e.message));
    for (const each of [sandboxes, claude]) {
      void each.stopIdle().catch((e: Error) => console.error("Could not stop idle sandboxes:", e.message));
    }
  }
}
