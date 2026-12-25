/**
 * The agents' browser, for looking at the app they work on. It runs inside the task's sandbox
 * (sandbox/browser.mjs), so it has the sandbox's network limits and never holds a Plenum session.
 */
import { eq } from "drizzle-orm";

import type { Db } from "@/db";
import { projects } from "@/db/schema";
import { headTail } from "@/lib/agents/truncate";
import { launchPreview, previewStatus, suggestPreview, validPort } from "@/lib/preview/process";
import type { Workspace } from "@/lib/runs/tools";
import type { ProjectEnv } from "@/lib/variables";
import { msg } from "@/lib/i18n";

export const BROWSER = "/usr/local/lib/plenum/browser.mjs";
const START_SECONDS = 90;

export type Screenshot = { data: string; width: number; height: number; path: string; screen: "desktop" | "phone" };

type Reply =
  | { ok: false; error: string }
  | {
      ok: true; done: string; screen: Screenshot["screen"]; url: string; title: string; text: string;
      problems: string[]; shot?: { data: string; width: number; height: number };
    };

export type BrowserResult = {
  /** What was done, where the browser is, and new errors. */
  summary: string;
  /** The page as text, for the model to act on. */
  view: string;
  shot?: Screenshot;
};

export type BrowserContext = {
  db: Db;
  sandbox: Workspace;
  projectId: string;
  workspace: string;
  signal: AbortSignal;
  secrets: Pick<ProjectEnv, "env" | "scrub">;
};

const ACTIONS = ["open", "click", "type", "press", "scroll", "read", "screenshot"];

/** `game` allows the playtest's actions, whose input lib/games has checked. */
export async function browse(context: BrowserContext, input: unknown, game = false): Promise<BrowserResult> {
  const { sandbox, workspace, signal, secrets } = context;
  const args = (input ?? {}) as Record<string, unknown>;
  const action = String(args.action);
  if (!ACTIONS.includes(action) && !(game && ["point", "hold", "look"].includes(action))) throw new Error(`"action" must be one of ${ACTIONS.join(", ")}`);
  signal.throwIfAborted();
  const request: Record<string, unknown> = { action };
  for (const key of ["ref", "text", "key", "direction", "screen", ...(game ? ["x", "y", "keys", "ms"] : [])]) request[key] = args[key];
  if ((action === "click" || action === "type") && !Number.isInteger(args.ref)) {
    throw new Error('"ref" must be the number of an element on the page');
  }
  if (action === "type" && typeof args.text !== "string") throw new Error('"text" must be a string');
  if (action === "open") {
    await ensureBrowser(context);
    request.url = await serve(context, args);
  }
  // As an argument: an exec's stdin is never closed, so there would be no telling where the request ends.
  const result = await sandbox.exec(workspace, ["node", BROWSER, JSON.stringify(request)], {
    signal, timeoutSeconds: 60, maxOutputBytes: 3 * 1024 * 1024,
  });
  let reply: Reply;
  try {
    reply = JSON.parse(result.stdout.toString()) as Reply;
  } catch {
    throw new Error(result.timedOut ? msg("The browser timed out.") : msg('The browser is not running. Use "open" first.'));
  }
  if (!reply.ok) throw new Error(secrets.scrub(reply.error));
  // Scrubbed before any cut, which could otherwise split a secret.
  const scrub = secrets.scrub;
  const summary = [
    reply.done,
    `Page: ${scrub(reply.url)} "${scrub(reply.title)}" (${reply.screen})`,
    reply.problems.length ? `Errors since the last step:\n${scrub(reply.problems.join("\n"))}` : "",
  ].filter(Boolean).join("\n");
  return {
    summary,
    view: headTail(scrub(reply.text)),
    shot: reply.shot && { ...reply.shot, path: scrub(reply.url), screen: reply.screen },
  };
}

/** A sandbox made before the image had a browser is recreated once. The files in the workspace stay. */
async function ensureBrowser({ sandbox, workspace, signal }: BrowserContext) {
  const present = async () => (await sandbox.exec(workspace, ["test", "-f", BROWSER], { signal })).exitCode === 0;
  if (await present()) return;
  await sandbox.upgrade?.(workspace);
  if (!(await present())) throw new Error(msg("The sandbox image has no browser yet. Plenum needs to be redeployed."));
}

/** The address to open, after starting the app if nothing answers on its port. */
async function serve({ db, sandbox, projectId, workspace, signal, secrets }: BrowserContext, args: Record<string, unknown>) {
  const [project] = await db.select({ command: projects.previewCommand, port: projects.previewPort }).from(projects)
    .where(eq(projects.id, projectId));
  const path = typeof args.url === "string" && args.url ? args.url : "/";
  const local = /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::(\d+))?(\/.*)?$/i.exec(path);
  if (!local && /^[a-z][a-z0-9+.-]*:|^\/\//i.test(path)) {
    throw new Error(msg("Only the app in the sandbox can be opened. Give a path, such as /settings."));
  }
  const given = typeof args.command === "string" ? args.command.trim() : "";
  const asked = local?.[1] ? Number(local[1]) : args.port;
  const suggested = (!given && !project?.command) || (asked === undefined && !project?.port)
    ? await suggestPreview(sandbox, workspace) : null;
  const port = asked ?? project?.port ?? suggested?.port;
  if (!validPort(port)) {
    throw new Error(msg('Give "command", which starts the app, and "port", which it listens on (1024 to 65535).'));
  }
  const address = `http://localhost:${port}${local ? (local[2] ?? "/") : `/${path.replace(/^\/+/, "")}`}`;

  let status = await previewStatus(sandbox, workspace, port);
  if (status.state === "running" && !given) return address;
  const command = given || project?.command || suggested?.command;
  if (status.state !== "starting" || given) {
    if (!command) throw new Error(msg('Nothing answers on that port. Give "command" to start the app.'));
    await launchPreview(sandbox, workspace, command, port, secrets.env);
  }
  for (let second = 0; second < START_SECONDS; second++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    signal.throwIfAborted();
    status = await previewStatus(sandbox, workspace, port);
    if (status.state === "running") return address;
    if (status.state !== "starting") break;
  }
  throw new Error(headTail(`The app did not start on port ${port}.\n${secrets.scrub(status.log)}`, 4_000));
}
