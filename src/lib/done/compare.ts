/**
 * Before and after pictures. The old version is unpacked beside the checkout and takes the preview's
 * place for a moment, so that only one copy of the app runs at a time.
 */
import { and, eq, gte } from "drizzle-orm";

import { projects, runEvents, runs } from "@/db/schema";
import { BROWSER } from "@/lib/browser";
import { saveImages, type Upload } from "@/lib/images";
import { launchPreview, previewStatus, stopPreview } from "@/lib/preview/process";
import { emit, type Proof, type RunEvent } from "@/lib/runs/events";
import type { TestRun } from "@/lib/runs/proof";
import { projectEnv } from "@/lib/variables";

const MAX_PAGES = 3;
const MIN_FREE_KB = 1_000_000;
const DIR = ".plenum-before";

/** `$0` is the folder, `$1` the commit. Installed packages are linked, not copied. */
const UNPACK = `
set -eu
exclude=$(git rev-parse --git-path info/exclude)
mkdir -p "$(dirname "$exclude")"
grep -qxF "/$0/" "$exclude" 2>/dev/null || echo "/$0/" >> "$exclude"
rm -rf -- "$0"; mkdir "$0"
git archive "$1" | tar -x -C "$0"
for d in node_modules vendor .venv; do [ -d "$d" ] && [ ! -e "$0/$d" ] && { cp -al "$d" "$0/$d" 2>/dev/null || ln -sfn "../$d" "$0/$d"; }; done
for f in .env .env.local; do [ -f "$f" ] && [ ! -e "$0/$f" ] && cp "$f" "$0/$f"; done
true`;

type Page = Proof["screenshots"][number];

export async function comparePages(context: TestRun, before: string): Promise<NonNullable<Proof["compared"]>> {
  const { db, sandbox, projectId, workspace, runId, conversationId, signal } = context;
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
  const { previewCommand: command, previewPort: port } = project;
  if (!command || !port) return [];
  const [started] = await db.select({ at: runs.createdAt }).from(runs).where(eq(runs.id, runId));
  const events = await db.select({ payload: runEvents.payload }).from(runEvents).where(and(
    eq(runEvents.conversationId, conversationId), eq(runEvents.type, "screenshot"), gte(runEvents.createdAt, started.at),
  )).orderBy(runEvents.id);
  const seen = new Map<string, Page>();
  for (const event of events) {
    const { imageId, path, screen } = event.payload as Extract<RunEvent, { type: "screenshot" }>;
    seen.set(`${screen} ${path}`, { imageId, path, screen });
  }
  const pages = [...seen.values()].slice(-MAX_PAGES);
  if (!pages.length) return [];

  const free = await sandbox.exec(workspace, ["awk", "/MemAvailable/{print $2}", "/proc/meminfo"], { signal });
  if (Number(free.stdout.toString()) < MIN_FREE_KB) {
    await emit(db, conversationId, { type: "notice", text: "Memory is low, so no before and after pictures were taken." });
    return [];
  }

  const { env } = await projectEnv(db, projectId);
  const browser = async (request: object) => {
    const result = await sandbox.exec(workspace, ["node", BROWSER, JSON.stringify(request)], {
      // A browser of its own, so that the agents' open page is left alone.
      env: ["PLENUM_BROWSER_DIR=/tmp/plenum-compare"], signal, timeoutSeconds: 60, maxOutputBytes: 3 * 1024 * 1024,
    });
    return JSON.parse(result.stdout.toString() || "{}");
  };
  /** Starts a version of the app and pictures each page. Null for a page that could not be opened. */
  const picture = async (start: string) => {
    await launchPreview(sandbox, workspace, start, port, env);
    let state = "starting";
    for (let i = 0; i < 60 && state !== "running"; i++) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      signal.throwIfAborted();
      ({ state } = await previewStatus(sandbox, workspace, port));
      if (state === "exited") break;
    }
    const shots: (Omit<Upload, "name"> | null)[] = [];
    for (const { path, screen } of pages) {
      const url = new URL(path, `http://localhost:${port}`);
      const local = `http://localhost:${port}${url.pathname}${url.search}`;
      const opened = state === "running" && (await browser({ action: "open", url: local, screen })).ok;
      const shot = opened ? (await browser({ action: "screenshot" })).shot : undefined;
      shots.push(shot ? { ...shot, mediaType: "image/jpeg" } : null);
    }
    return shots;
  };

  const earlier = await previewStatus(sandbox, workspace, port);
  const unpacked = await sandbox.exec(workspace, ["sh", "-c", UNPACK, DIR, before], { signal, timeoutSeconds: 120 });
  if (unpacked.exitCode !== 0) return [];
  let olds, news;
  try {
    await stopPreview(sandbox, workspace);
    olds = await picture(`cd ${DIR} && {\n${command}\n}`);
    await stopPreview(sandbox, workspace);
    news = await picture(command);
  } finally {
    await stopPreview(sandbox, workspace);
    await sandbox.exec(workspace, ["rm", "-rf", "--", DIR], { timeoutSeconds: 120 });
    // Left as it was found.
    if (earlier.state === "running" || earlier.state === "starting") {
      await launchPreview(sandbox, workspace, command, port, env);
    }
  }
  const compared: NonNullable<Proof["compared"]> = [];
  for (const [i, { path, screen }] of pages.entries()) {
    const old = olds[i], now = news[i];
    // The same picture twice says nothing changed there.
    if (!old || !now || old.data === now.data) continue;
    const [a, b] = await saveImages(db, conversationId, [{ ...old, name: "before" }, { ...now, name: "after" }]);
    compared.push({ path, screen, before: a.id, after: b.id });
  }
  return compared;
}
