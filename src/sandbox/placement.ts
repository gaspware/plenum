/** Which computer's Docker a checkout's containers run on: the server's, or one of the owner's. */
import { eq, or, sql } from "drizzle-orm";

import { getDb } from "@/db";
import { projects, runners, workspaces } from "@/db/schema";
import * as hub from "@/lib/runners/hub";

import type { SandboxConfig } from "./config";
import { Docker } from "./docker";
import * as sandboxUse from "./limit";
import { msg } from "@/lib/i18n";

/** How long a running task waits for its computer to come back. */
const WAIT_MS = 10 * 60_000;

export class RunnerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RunnerError";
  }
}

export async function runnerOf(checkout: string) {
  // Sandbox tests run without a database.
  if (!process.env.DATABASE_URL) return null;
  const [row] = await getDb()
    .select({ id: runners.id, name: runners.name, revokedAt: runners.revokedAt, userId: runners.userId, ownerId: projects.userId })
    .from(projects).innerJoin(runners, eq(runners.id, projects.runnerId))
    .where(or(eq(projects.id, checkout), sql`${projects.id} in (select ${workspaces.projectId} from ${workspaces} where ${eq(workspaces.id, checkout)})`))
    .limit(1);
  return row ?? null;
}

/** The Docker client of the computer a checkout runs on. A task waits for it if it is away. */
export async function dockerFor(checkout: string, config: SandboxConfig): Promise<Docker> {
  const runner = await runnerOf(checkout);
  if (!runner) return new Docker(config.dockerHost);
  if (runner.revokedAt || runner.userId !== runner.ownerId) {
    throw new RunnerError(msg(`The computer "${runner.name}" was removed. Choose where this project runs in its settings.`));
  }
  const signal = sandboxUse.runSignal(checkout);
  if (!(await hub.waitFor(runner.id, signal ? WAIT_MS : 0, signal))) {
    signal?.throwIfAborted();
    throw new RunnerError(hub.linkOf(runner.id)?.problem ?? msg(`The computer "${runner.name}" is offline.`));
  }
  return new Docker(await hub.dockerHostOf(runner.id));
}

/** Every Docker that can be reached now: the server's first. */
export async function machines(config: SandboxConfig) {
  const hosts = [config.dockerHost, ...(await Promise.all(hub.connected().map(hub.dockerHostOf)))];
  return hosts.map((host) => new Docker(host));
}
