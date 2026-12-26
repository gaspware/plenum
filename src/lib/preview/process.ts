/** The app's process in the sandbox: started detached, found again through files in /tmp. */
import { eq } from "drizzle-orm";

import type { Db } from "@/db";
import { projects } from "@/db/schema";
import type { Workspace } from "@/lib/runs/tools";

import { previewConfig } from "./config";
import { msg } from "@/lib/i18n";

export const MAX_PREVIEW_COMMAND = 2000;
const LOG_BYTES = 20_000;
const DIR = "/tmp/plenum-preview";

/** The pid file goes first, so a status check in between never reports a crash. */
const STOP = `if [ -s ${DIR}/pid ]; then pid=$(cat ${DIR}/pid); rm -f ${DIR}/pid; kill -s KILL -- "-$pid" 2>/dev/null; fi; true`;
/** setsid gives the app its own process group, so that Stop takes its children too. */
const START = `${STOP}
mkdir -p ${DIR}
: > ${DIR}/log
setsid sh -c 'echo $$ > ${DIR}/pid; exec sh -c "$0"' "$0" >> ${DIR}/log 2>&1 < /dev/null &
for i in 1 2 3 4 5 6 7 8 9 10; do [ -s ${DIR}/pid ] && break; sleep 0.1; done`;
/** Prints "running|exited|stopped", "open|closed" for the port, then the end of the log. */
const STATUS = `if [ ! -e ${DIR}/pid ]; then echo stopped; elif kill -0 -- "-$(cat ${DIR}/pid)" 2>/dev/null; then echo running; else echo exited; fi
node -e 'const s=require("net").connect(+process.argv[1],"127.0.0.1",()=>{console.log("open");process.exit()});s.on("error",()=>console.log("closed"))' "$0"
tail -c ${LOG_BYTES} ${DIR}/log 2>/dev/null; true`;

/** Expo puts this address in what it sends a phone, in place of its own inside the sandbox. */
function expoEnv() {
  const config = previewConfig();
  return "problem" in config ? [] : [`EXPO_PACKAGER_PROXY_URL=${config.origin}`];
}

export const isExpo = (command: string) => /\bexpo\b/.test(command);

export const validPort = (port: unknown): port is number =>
  typeof port === "number" && Number.isInteger(port) && port >= 1024 && port <= 65535;

export async function startPreview(
  db: Db, sandbox: Workspace, project: { id: string; workspace?: string },
  command: string, port: number, env: string[] = [],
) {
  // The command and port belong to the project; the app runs in the checkout.
  await db.update(projects).set({ previewCommand: command, previewPort: port }).where(eq(projects.id, project.id));
  await launchPreview(sandbox, project.workspace ?? project.id, command, port, env);
}

/** Starts, or restarts, the app in a checkout. */
export async function launchPreview(sandbox: Workspace, projectId: string, command: string, port: number, env: string[] = []) {
  await sandbox.ensure(projectId);
  // The project's variables come last, so they win over these defaults.
  const result = await sandbox.exec(projectId, ["sh", "-c", START, command], {
    env: [`PORT=${port}`, "HOST=127.0.0.1", "BROWSER=none", ...expoEnv(), ...env], timeoutSeconds: 30,
  });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString() || msg("Could not start the app"));
}

export async function stopPreview(sandbox: Workspace, projectId: string) {
  await sandbox.ensure(projectId);
  await sandbox.exec(projectId, ["sh", "-c", STOP], { timeoutSeconds: 30 });
}

export type PreviewState = "stopped" | "starting" | "running" | "exited";

export function parseStatus(output: string): { state: PreviewState; log: string } {
  const [process, port, ...log] = output.split("\n");
  // A port can answer without our process, when the app was started from the terminal.
  const state = port === "open" ? "running" : process === "running" ? "starting" : process === "exited" ? "exited" : "stopped";
  // Terminal colour codes would show as noise.
  return { state, log: log.join("\n").replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "") };
}

export async function previewStatus(sandbox: Workspace, projectId: string, port: number) {
  await sandbox.ensure(projectId);
  const result = await sandbox.exec(projectId, ["sh", "-c", STATUS, String(port)], { timeoutSeconds: 20 });
  return parseStatus(result.stdout.toString());
}

/** A command and port that fit the files at the repository root, or null. */
export async function suggestPreview(sandbox: Workspace, projectId: string) {
  await sandbox.ensure(projectId);
  const listing = await sandbox.exec(projectId, ["ls", "-A"]);
  const files = new Set(listing.stdout.toString().split("\n"));
  if (files.has("package.json")) {
    try {
      const manifest = JSON.parse((await sandbox.readFile(projectId, "package.json")).toString());
      const manager = files.has("pnpm-lock.yaml") ? "corepack pnpm" : files.has("yarn.lock") ? "corepack yarn" : "npm";
      if (manifest?.dependencies?.expo) {
        return { command: `[ -d node_modules ] || ${manager} install; npx expo start --port 8081`, port: 8081 };
      }
      const script = ["dev", "start"].find((name) => manifest?.scripts?.[name]);
      if (script) {
        const text = String(manifest.scripts[script]);
        const port = /\bvite\b/.test(text) ? 5173 : /\bastro\b/.test(text) ? 4321 : /\bng serve\b/.test(text) ? 4200 : 3000;
        return { command: `[ -d node_modules ] || ${manager} install; ${manager} run ${script}`, port };
      }
    } catch {
      // An unreadable manifest suggests nothing; try the other kinds.
    }
  }
  // A Godot game runs on the virtual screen, which the preview shows (needs GAMES=1).
  if (files.has("project.godot")) return { command: "plenum-window 'godot --path . --rendering-driver opengl3 --print-fps'", port: 6080 };
  if (files.has("manage.py")) return { command: "python3 manage.py runserver 127.0.0.1:8000", port: 8000 };
  if (files.has("index.html")) return { command: "python3 -m http.server 8000 --bind 127.0.0.1", port: 8000 };
  return null;
}
