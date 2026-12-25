"use client";

import { msg } from "@/lib/i18n";
import { T } from "@/lib/i18n/client";
import "@xterm/xterm/css/xterm.css";

import { FitAddon } from "@xterm/addon-fit";
import { Terminal as Xterm, type ITheme } from "@xterm/xterm";
import { useEffect, useRef, type RefObject } from "react";

import { FILES_CHANGED } from "@/lib/files/signals";
import { createInputQueue } from "@/lib/ui/input-queue";
import { matches } from "@/lib/ui/shortcuts";

/** How long output must be quiet after Enter before the file views look again. */
const SETTLED_MS = 1500;

const DARK: ITheme = {
  background: "#171717", foreground: "#fafafa", cursor: "#fafafa", selectionBackground: "#525252",
};
// The default colours are made for a dark background; these read on a light one.
const LIGHT: ITheme = {
  background: "#ffffff", foreground: "#171717", cursor: "#171717", selectionBackground: "#d4d4d4",
  black: "#000000", red: "#b91c1c", green: "#15803d", yellow: "#854d0e", blue: "#1d4ed8",
  magenta: "#7e22ce", cyan: "#0e7490", white: "#525252", brightBlack: "#666666", brightRed: "#dc2626",
  brightGreen: "#166534", brightYellow: "#a16207", brightBlue: "#2563eb", brightMagenta: "#9333ea",
  brightCyan: "#0f766e", brightWhite: "#737373",
};

/** Keys a phone keyboard lacks. Arrows differ in full-screen programs. */
const KEYS: [string, (application: boolean) => string, string][] = [
  [msg("Esc"), () => "\x1b", "Escape"],
  ["Tab", () => "\t", "Tab"],
  ["Ctrl+C", () => "\x03", msg("Interrupt")],
  ["↑", (app) => (app ? "\x1bOA" : "\x1b[A"), msg("Up")],
  ["↓", (app) => (app ? "\x1bOB" : "\x1b[B"), msg("Down")],
  ["←", (app) => (app ? "\x1bOD" : "\x1b[D"), msg("Left")],
  ["→", (app) => (app ? "\x1bOC" : "\x1b[C"), msg("Right")],
];

export type ScreenHandle = { focus: () => void; type: (text: string) => void };

type Props = {
  url: string;
  handleRef: RefObject<ScreenHandle | null>;
  /** The stream is over: the shell ended, or the server no longer has it. */
  onEnd: () => void;
  /** Look for changed files after any input, not only Enter: Claude Code also acts on single keys. */
  watch?: boolean;
};

const decode = (data: string) => Uint8Array.from(atob(data), (c) => c.charCodeAt(0));

export default function TerminalScreen({ url, handleRef, onEnd, watch = false }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const terminal = useRef<Xterm>(null);
  const ended = useRef(onEnd);
  useEffect(() => {
    ended.current = onEnd;
  });

  useEffect(() => {
    const element = host.current!;
    const theme = () => (document.documentElement.classList.contains("dark") ? DARK : LIGHT);
    const term = new Xterm({
      cursorBlink: true, fontSize: 13, scrollback: 5000, theme: theme(),
      // Programs pick colours that can vanish into the background.
      minimumContrastRatio: 4.5,
      fontFamily: getComputedStyle(element).fontFamily,
    });
    terminal.current = term;
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(element);

    const post = (body: object) =>
      fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const send = createInputQueue(async (data) => (await post({ data })).ok);
    const size = () => void post({ cols: term.cols, rows: term.rows }).catch(() => {});

    /** Replayed output asks the terminal things that were answered the first time. */
    let replaying = 0;
    let entered = false;
    let settle: ReturnType<typeof setTimeout> | undefined;
    const changed = () => window.dispatchEvent(new Event(FILES_CHANGED));

    term.onData((data) => {
      if (replaying) return;
      if (watch || data.includes("\r")) entered = true;
      send(data);
    });
    term.onResize(size);
    term.attachCustomKeyEventHandler((event) => {
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      // Left to the browser: the shortcut that leads here, and copy and paste.
      if (matches("terminal", event)) return false;
      if (mod && key === "c" && (event.shiftKey || term.hasSelection())) return false;
      return !(mod && key === "v");
    });

    const source = new EventSource(url);
    source.addEventListener("reset", () => {
      term.reset();
      size();
    });
    source.addEventListener("replay", ({ data }: MessageEvent<string>) => {
      replaying++;
      term.write(decode(data), () => replaying--);
    });
    source.onmessage = ({ data }) => {
      term.write(decode(data));
      if (!entered) return;
      clearTimeout(settle);
      settle = setTimeout(() => {
        entered = false;
        changed();
      }, SETTLED_MS);
    };
    const over = () => {
      source.close();
      changed();
      ended.current();
    };
    source.addEventListener("exit", over);
    // Lost connections reconnect by themselves; a refusal does not.
    source.onerror = () => source.readyState === EventSource.CLOSED && over();

    // Fitting a hidden element would give a size of nothing.
    const resize = new ResizeObserver(() => element.offsetWidth && element.offsetHeight && fit.fit());
    resize.observe(element);
    const recolor = new MutationObserver(() => (term.options.theme = theme()));
    recolor.observe(document.documentElement, { attributeFilter: ["class"] });
    // Another window showing this terminal may have changed its size.
    window.addEventListener("focus", size);

    handleRef.current = {
      focus: () => term.focus(),
      type: (text) => {
        entered = true;
        send(text);
      },
    };
    return () => {
      handleRef.current = null;
      clearTimeout(settle);
      source.close();
      resize.disconnect();
      recolor.disconnect();
      window.removeEventListener("focus", size);
      term.dispose();
    };
  }, [url, handleRef, watch]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="min-h-0 flex-1 overflow-hidden rounded-md border bg-white p-2 dark:bg-[#171717]">
        <div ref={host} className="h-full overflow-hidden font-mono" />
      </div>
      <div className="flex gap-1 overflow-x-auto lg:hidden">
        {KEYS.map(([label, data, name]) => (
          <button
            key={label} type="button" aria-label={name} className="min-w-11 grow rounded-md border px-2 font-mono text-sm"
            // Keeps the phone keyboard open.
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => terminal.current?.input(data(terminal.current.modes.applicationCursorKeysMode))}
          >
            <T k={label} />
          </button>
        ))}
      </div>
    </div>
  );
}
