/** Runs a repository's devcontainer.json setup commands in a checkout's sandbox, as the sandbox user. */
import { eq } from "drizzle-orm";

import type { Db } from "@/db";
import { projects } from "@/db/schema";
import { projectEnv } from "@/lib/variables";
import { Sandboxes } from "@/sandbox";
import { withWriteLock } from "@/sandbox/lock";

import { FILES, setupPlan, type DevSetup } from "./rules";

const MAX_LOG = 20_000;
type Sandbox = Pick<Sandboxes, "ensure" | "exec" | "readFile">;

/** Does nothing without a devcontainer.json. Never throws: a failed setup is shown, not fatal. */
export async function runSetup(db: Db, projectId: string, checkout = projectId, sandbox: Sandbox = new Sandboxes()) {
  let log = "";
  let ignored: string[] = [];
  let found = false;
  const save = (state: DevSetup["state"]) =>
    db.update(projects)
      .set({ devSetup: { state, at: new Date().toISOString(), log: log.slice(-MAX_LOG), ignored } })
      .where(eq(projects.id, projectId));
  try {
    await sandbox.ensure(checkout);
    let text: string | undefined;
    for (const file of FILES) {
      text = await sandbox.readFile(checkout, file).then(String, () => undefined);
      if (text !== undefined) break;
    }
    if (text === undefined) return false;
    found = true;
    const plan = setupPlan(text);
    ignored = plan.ignored;
    await save("running");
    const { env, scrub } = await projectEnv(db, projectId);
    for (const step of plan.steps) {
      const result = await withWriteLock(checkout, () =>
        sandbox.exec(checkout, step.command, { env: [...plan.env, ...env] }));
      log += scrub(`$ ${step.name}\n${result.stdout}${result.stderr}\n`);
      if (result.exitCode !== 0) {
        log += result.timedOut ? "Timed out.\n" : `Exited with ${result.exitCode}.\n`;
        await save("failed");
        return true;
      }
    }
    await save("ok");
  } catch (error) {
    console.error("Dev environment setup failed:", (error as Error).message);
    log += `${(error as Error).message}\n`;
    if (found) await save("failed").catch(() => {});
  }
  return found;
}
