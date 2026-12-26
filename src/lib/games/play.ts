/**
 * The playtest agent's hands: it plays a game in the sandbox, either a web page in the agents' browser or a
 * program on the virtual screen of `plenum-window` (sandbox/window.sh), which the preview shows live.
 */
import { headTail } from "@/lib/agents/truncate";
import { browse, type BrowserContext, type BrowserResult } from "@/lib/browser";
import { startPreview } from "@/lib/preview/process";
import { msg } from "@/lib/i18n";

export const WINDOW_PORT = 6080;
/** A playtest ends by itself, besides the run's step and money budgets. */
export const MAX_MINUTES = 15;
export const MAX_ACTIONS = 120;
const MAX_HOLD_MS = 10_000;
const SIZE = { width: 1024, height: 640 };

const KEYS = ["Up", "Down", "Left", "Right", "Space", "Enter", "Escape", "Tab", "Shift", "Control"];
const XKEYS: Record<string, string> = { Space: "space", Enter: "Return", Shift: "Shift_L", Control: "Control_L" };

const DIR = "/tmp/plenum-window";
/** Prints the state, a picture, then the end of the program's output. */
const LOOK = `if [ -e ${DIR}/exit ]; then echo "exited with code $(cat ${DIR}/exit)"; elif [ -e ${DIR}/pid ]; then echo running; else echo "not started"; fi
DISPLAY=:99 import -window root -quality 60 jpg:- 2>/dev/null | base64 -w0; echo
tail -c 4000 ${DIR}/log 2>/dev/null; true`;

export const shellQuote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

const sessions = new WeakMap<AbortSignal, { until: number; actions: number }>();

/** Throws once this run has played long enough. */
export function spend(signal: AbortSignal, now = Date.now()) {
  const session = sessions.get(signal) ?? { until: now + MAX_MINUTES * 60_000, actions: 0 };
  sessions.set(signal, session);
  if (now > session.until || ++session.actions > MAX_ACTIONS) {
    throw new Error(msg(`The playtest's limit of ${MAX_MINUTES} minutes or ${MAX_ACTIONS} actions is reached. Write your report now.`));
  }
}

export function readInput(input: unknown) {
  const args = (input ?? {}) as Record<string, unknown>;
  const action = String(args.action);
  if (!["start", "look", "click", "keys"].includes(action)) throw new Error('"action" must be start, look, click or keys');
  const target = args.target === "window" ? "window" as const : "web" as const;
  const ms = Math.min(Math.max(Math.round(Number(args.ms) || (action === "keys" ? 200 : 500)), 0), MAX_HOLD_MS);
  const point = (value: unknown, max: number) => {
    const n = Math.round(Number(value));
    if (!(n >= 0 && n < max)) throw new Error(`"x" and "y" must be inside the ${SIZE.width}x${SIZE.height} screen`);
    return n;
  };
  const keys = Array.isArray(args.keys) ? args.keys.map(String) : [];
  if (action === "keys" && (!keys.length || keys.length > 4 || !keys.every((k) => KEYS.includes(k) || /^[a-z0-9]$/.test(k)))) {
    throw new Error(`"keys" must be one to four of ${KEYS.join(", ")}, a to z or 0 to 9`);
  }
  return {
    action, target, ms, keys,
    ...(action === "click" && { x: point(args.x, SIZE.width), y: point(args.y, SIZE.height) }),
    command: typeof args.command === "string" ? args.command.trim() : "",
    url: args.url, port: args.port,
  };
}

export async function play(context: BrowserContext, input: unknown): Promise<BrowserResult> {
  spend(context.signal);
  const args = readInput(input);
  if (args.target === "web") {
    const { action, x, y, keys, ms, url, port, command } = args;
    if (action === "start") return browse(context, { action: "open", url, port, command, screen: "desktop" }, true);
    const request = action === "click" ? { action: "point", x, y }
      : action === "keys" ? { action: "hold", keys, ms } : { action: "look", ms };
    return browse(context, request, true);
  }
  return playWindow(context, args);
}

async function playWindow(context: BrowserContext, args: ReturnType<typeof readInput>): Promise<BrowserResult> {
  const { db, sandbox, projectId, workspace, signal, secrets } = context;
  const run = (script: string, ...rest: string[]) =>
    sandbox.exec(workspace, ["sh", "-c", script, ...rest], { signal, timeoutSeconds: 40, maxOutputBytes: 3 * 1024 * 1024 });
  let done = "";
  if (args.action === "start") {
    if (!args.command) throw new Error(msg('Give "command", which starts the game, such as godot --path . --rendering-driver opengl3 --print-fps'));
    await sandbox.ensure(workspace);
    // A sandbox made before the image could do this is recreated once. The files in the workspace stay.
    if ((await run("command -v plenum-window && command -v Xvfb")).exitCode !== 0) await sandbox.upgrade?.(workspace);
    if ((await run("command -v plenum-window && command -v Xvfb")).exitCode !== 0) {
      throw new Error(msg("This sandbox has no window view. The server needs GAMES=1 and the default sandbox image."));
    }
    await startPreview(db, sandbox, { id: projectId, workspace }, `plenum-window ${shellQuote(args.command)}`, WINDOW_PORT, secrets.env);
    await run("sleep 8");
    done = "Started. The user can watch and play in the Preview tab.";
  } else if (args.action === "click") {
    await run(`DISPLAY=:99 xdotool mousemove ${args.x} ${args.y} mousedown 1 sleep 0.08 mouseup 1; sleep 0.5`);
    done = `Clicked at ${args.x},${args.y}.`;
  } else if (args.action === "keys") {
    const names = args.keys.map((k) => XKEYS[k] ?? k).join(" ");
    await run(`export DISPLAY=:99; xdotool keydown ${names}; sleep ${args.ms / 1000}; xdotool keyup ${names}; sleep 0.3`);
    done = `Held ${args.keys.join("+")} for ${args.ms} ms.`;
  } else {
    await run(`sleep ${args.ms / 1000}`);
    done = `Waited ${args.ms} ms.`;
  }
  const [state = "", data = "", ...log] = (await run(LOOK)).stdout.toString().split("\n");
  const output = headTail(secrets.scrub(log.join("\n")), 4_000);
  return {
    summary: `${done}\nProgram: ${state}`,
    view: `Output of the program:\n${output || "(none)"}`,
    shot: data ? { ...SIZE, data, path: "the game window", screen: "desktop" } : undefined,
  };
}
