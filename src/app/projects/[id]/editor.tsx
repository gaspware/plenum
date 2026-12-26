"use client";

import { css } from "@codemirror/lang-css";
import { go } from "@codemirror/lang-go";
import { html } from "@codemirror/lang-html";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { yaml } from "@codemirror/lang-yaml";
import { StreamLanguage, syntaxHighlighting } from "@codemirror/language";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { vb } from "@codemirror/legacy-modes/mode/vb";
import { Compartment, EditorState, Text, type Extension } from "@codemirror/state";
import { classHighlighter } from "@lezer/highlight";
import { basicSetup, EditorView } from "codemirror";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import type { OpenFile } from "@/lib/files";
import type { FileStatus } from "@/lib/files/git";
import { ASK_AI, FILES_CHANGED } from "@/lib/files/signals";
import { useCommands } from "@/lib/ui/commands";
import { SHORTCUTS, useShortcut } from "@/lib/ui/shortcuts";
import { scoped } from "@/lib/ui/scope";

import { gitExtension } from "./git-marks";
import { Intelligence, SUPPORTED } from "./intelligence";
import type { Place } from "./search";

const LANGUAGES: [RegExp, () => Extension][] = [
  [/\.[cm]?js$|\.jsx$/i, () => javascript({ jsx: true })],
  [/\.[cm]?ts$/i, () => javascript({ typescript: true })],
  [/\.tsx$/i, () => javascript({ typescript: true, jsx: true })],
  [/\.py$/i, python],
  [/\.json$/i, json],
  [/\.(md|markdown)$/i, markdown],
  [/\.ya?ml$/i, yaml],
  [/\.css$/i, css],
  [/\.html?$/i, html],
  [/\.(sh|bash|zsh)$/i, () => StreamLanguage.define(shell)],
  [/\.go$/i, go],
  [/\.(bas|cls|frm|vba)$/i, () => StreamLanguage.define(vb)],
  [/\.osts$/i, json],
];

/** Colors come from globals.css, so the editor follows the theme without being rebuilt. */
const THEME = EditorView.theme({
  "&": { height: "100%", fontSize: "13px" },
  "& .cm-scroller": { overflow: "auto" },
  "& .cm-gutters": { backgroundColor: "var(--muted)", color: "var(--muted-foreground)", border: "none" },
  "& .cm-cursor": { borderLeftColor: "var(--foreground)" },
  "& .cm-activeLine, & .cm-activeLineGutter": { backgroundColor: "color-mix(in oklab, var(--foreground) 6%, transparent)" },
  "& .cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground": {
    backgroundColor: "color-mix(in oklab, var(--foreground) 18%, transparent)",
  },
  "& .cm-git-gutter": { width: "4px" },
  "& .cm-git": { width: "3px", height: "100%" },
  "& .cm-git-added": { backgroundColor: "#16a34a" },
  "& .cm-git-modified": { backgroundColor: "#2563eb" },
  "& .cm-git-deleted": { height: "3px", width: "4px", backgroundColor: "#dc2626" },
  "& .cm-panels, & .cm-tooltip": { backgroundColor: "var(--popover)", color: "var(--popover-foreground)" },
});

const MAX_ASK = 45_000;

/** Types that a common formatter handles. */
const FORMATTABLE = /\.([cm]?[jt]s|[jt]sx|json5?|jsonc|css|scss|less|html?|md|markdown|ya?ml|vue|svelte|graphql|py|pyi|go)$/i;

/** Selects the waiting place and scrolls to it, once the editor shows the file. */
function goTo(view: EditorView | null, jump: { current: Reveal | undefined }) {
  const place = jump.current;
  if (!view || !place) return;
  jump.current = undefined;
  // After this render, so that a panel that was hidden has a size to scroll in.
  requestAnimationFrame(() => {
    if (!view.dom.isConnected) return;
    const { doc } = view.state;
    const line = doc.line(Math.min(Math.max(place.line, 1), doc.lines));
    const anchor = Math.min(line.from + place.column, line.to);
    view.dispatch({
      selection: { anchor, head: Math.min(anchor + place.length, line.to) },
      effects: EditorView.scrollIntoView(anchor, { y: "center" }),
    });
    view.focus();
  });
}

type Selection = { from: number; to: number; text: string };

/** A place to jump to; a new `id` jumps again. `column` and `length` count UTF-16 units. */
export type Reveal = { id: number; line: number; column: number; length: number };

type Props = {
  projectId: string; scope: string; path: string;
  /** False while another tab shows: reloads wait until it shows again. */
  active: boolean;
  /** Takes the shortcuts and commands; in a split view only one side does. */
  focused: boolean;
  onDirty: (dirty: boolean) => void;
  /** Where a question goes; in the workspace it is the chat beside the editor. */
  onAsk?: (message: string) => Promise<boolean>;
  reveal?: Reveal;
  /** Files with unsaved edits, and how to jump to another place. */
  unsaved: string[];
  onOpen: (path: string, place: Place) => void;
  /** How the file differs from the last commit. */
  status?: FileStatus;
};

export function Editor({ projectId, scope, path, active, focused, onDirty, onAsk, reveal, unsaved, onOpen, status }: Props) {
  const tr = useT();
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(null);
  /** The content on disk as far as this editor knows. */
  const saved = useRef<{ doc: Text; version: string }>(null);
  /** Loads and saves run one at a time, so a slow load cannot undo a save. */
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const actions = useRef<{ save: (overwrite?: boolean) => void; reload: () => void; refresh: () => void }>(null);
  const shown = useRef(active);
  /** A change arrived while hidden. */
  const stale = useRef(false);
  /** A jump that waits for the file to load. */
  const jump = useRef<Reveal>(undefined);
  const [notice, setNotice] = useState(tr("Loading…"));
  const [dirty, setDirty] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState("");
  const [selection, setSelection] = useState<Selection>();
  const [question, setQuestion] = useState("");
  const [copied, setCopied] = useState(false);
  /** Counts editor states, so code intelligence can be added to each. */
  const [loaded, setLoaded] = useState(0);
  const [extra] = useState(() => new Compartment());
  const configure = useCallback(
    (target: EditorView, extensions: Extension) => target.dispatch({ effects: extra.reconfigure(extensions) }),
    [extra],
  );
  const [changes] = useState(() => new Compartment());
  /** The committed text, when there is one to compare with. */
  const [committed, setCommitted] = useState<string>();
  const [diff, setDiff] = useState(false);
  const source = status?.mark === "M" ? path : status?.mark === "R" ? status.from : undefined;
  const [formatting, setFormatting] = useState(false);
  const formattable = FORMATTABLE.test(path) && !notice;

  async function format() {
    const target = view.current;
    if (!target || formatting) return;
    const { doc } = target.state;
    setFormatting(true);
    const response = await fetch(scoped(`/api/projects/${projectId}/format`, scope), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path, content: target.state.sliceDoc() }),
    }).catch(() => null);
    const content = response?.ok ? ((await response.json()) as { content: string }).content : undefined;
    const failure = content === undefined ? (response ? await response.text() : tr("Could not reach the server.")) : "";
    setFormatting(false);
    if (view.current !== target) return;
    if (content === undefined) return setError(failure);
    if (target.state.doc !== doc) return setError(tr("The file changed while it was formatted. Try again."));
    setError("");
    // Only the part that differs is replaced, so the cursor and scroll position stay.
    const before = doc.toString();
    const after = content.replace(/\r\n|\r/g, "\n");
    let from = 0;
    while (from < before.length && before[from] === after[from]) from++;
    let end = 0;
    while (end < before.length - from && end < after.length - from && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
    if (from === before.length && from === after.length) return;
    target.dispatch({
      changes: { from, to: before.length - end, insert: Text.of(after.slice(from, after.length - end).split("\n")) },
      userEvent: "input.format",
    });
  }
  useShortcut("format", () => focused && formattable && void format());
  useShortcut("save", () => focused && actions.current?.save());
  useCommands(() => (focused ? [
    { title: tr("Save the file"), keys: SHORTCUTS.save.label, run: () => actions.current?.save() },
    ...(formattable ? [{ title: tr("Format the file"), keys: SHORTCUTS.format.label, run: () => void format() }] : []),
    { title: tr("Copy the file's path"), run: () => void copyPath() },
    ...(committed === undefined ? [] : [{ title: diff ? tr("Hide the diff") : tr("Show the diff"), run: () => setDiff(!diff) }]),
  ] : []));

  useEffect(() => onDirty(dirty), [dirty, onDirty]);

  useEffect(() => {
    if (!source) return;
    let closed = false;
    const load = async () => {
      const url = scoped(`/api/projects/${projectId}/git?original=${encodeURIComponent(source)}`, scope);
      const response = await fetch(url).catch(() => null);
      if (!response?.ok) return;
      const { content } = (await response.json()) as { content: string | null };
      if (!closed) setCommitted(content ?? undefined);
    };
    void load();
    window.addEventListener(FILES_CHANGED, load);
    return () => {
      closed = true;
      window.removeEventListener(FILES_CHANGED, load);
      setCommitted(undefined);
    };
  }, [projectId, scope, source]);

  useEffect(() => {
    view.current?.dispatch({
      effects: changes.reconfigure(committed === undefined ? [] : gitExtension(committed, diff)),
    });
  }, [committed, diff, loaded, changes]);

  useEffect(() => {
    jump.current = reveal;
    goTo(view.current, jump);
  }, [reveal]);

  useEffect(() => {
    shown.current = active;
    if (!active || !stale.current) return;
    stale.current = false;
    actions.current?.refresh();
  }, [active]);

  useEffect(() => {
    let closed = false;
    const url = scoped(`/api/projects/${projectId}/file`, scope);
    const isDirty = () => Boolean(view.current && saved.current && !view.current.state.doc.eq(saved.current.doc));
    const run = (task: () => Promise<void>) => {
      queue.current = queue.current.then(task).catch(() => setError(tr("Could not reach the server.")));
    };

    function show(content: string, version: string) {
      const separator = content.includes("\r\n") ? "\r\n" : "\n";
      const language = LANGUAGES.find(([pattern]) => pattern.test(path))?.[1];
      const state = EditorState.create({
        doc: content,
        extensions: [
          basicSetup,
          changes.of([]),
          extra.of([]),
          EditorState.lineSeparator.of(separator),
          language?.() ?? [],
          EditorView.contentAttributes.of({ "aria-label": path }),
          THEME,
          syntaxHighlighting(classHighlighter),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) setDirty(isDirty());
            if (!update.selectionSet && !update.docChanged) return;
            const { from, to } = update.state.selection.main;
            const { doc } = update.state;
            // A selection ending at the start of a line does not include that line.
            const last = doc.lineAt(to).from === to ? to - 1 : to;
            setSelection(
              from === to
                ? undefined
                : { from: doc.lineAt(from).number, to: doc.lineAt(last).number, text: update.state.sliceDoc(from, to) },
            );
          }),
        ],
      });
      if (view.current) view.current.setState(state);
      else view.current = new EditorView({ state, parent: host.current! });
      saved.current = { doc: state.doc, version };
      setDirty(false);
      setSelection(undefined);
      goTo(view.current, jump);
      setLoaded((n) => n + 1);
    }

    /** `discard` replaces unsaved edits; otherwise a newer version on disk only raises a warning. */
    const load = (discard: boolean) =>
      run(async () => {
        const response = await fetch(scoped(`/api/projects/${projectId}/file?path=${encodeURIComponent(path)}`, scope));
        if (closed) return;
        if (!response.ok) return setError(await response.text());
        const file = (await response.json()) as OpenFile;
        if (closed) return;
        setError("");
        if ("notice" in file) {
          view.current?.destroy();
          view.current = saved.current = null;
          setDirty(false);
          setSelection(undefined);
          return setNotice(file.notice);
        }
        if (!discard && file.version === saved.current?.version) return;
        if (!discard && isDirty()) return setConflict(true);
        setNotice("");
        setConflict(false);
        show(file.content, file.version);
      });

    const save = (overwrite = false) =>
      run(async () => {
        if (!view.current || !saved.current) return;
        const { doc } = view.current.state;
        const content = view.current.state.sliceDoc();
        const response = await fetch(url, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ path, content, version: overwrite ? undefined : saved.current.version }),
        });
        if (response.status === 409) return setConflict(true);
        if (!response.ok) return setError(await response.text());
        saved.current = { doc, version: (await response.json()).version };
        setError("");
        setConflict(false);
        setDirty(isDirty());
        // The tree, the Changes tab and other windows show the file too.
        window.dispatchEvent(new Event(FILES_CHANGED));
      });

    const refresh = () => {
      if (shown.current) load(false);
      else stale.current = true;
    };
    actions.current = { save, reload: () => load(true), refresh: () => load(false) };
    load(false);
    const warn = (event: BeforeUnloadEvent) => isDirty() && event.preventDefault();
    window.addEventListener(FILES_CHANGED, refresh);
    window.addEventListener("beforeunload", warn);
    return () => {
      closed = true;
      window.removeEventListener(FILES_CHANGED, refresh);
      window.removeEventListener("beforeunload", warn);
      view.current?.destroy();
      view.current = saved.current = null;
    };
  }, [projectId, scope, path, extra, changes, tr]);

  async function ask(event: FormEvent) {
    event.preventDefault();
    if (!selection) return;
    const { from, to, text } = selection;
    if (text.length > MAX_ASK) return setError(tr("The selection is too long to send."));
    // A fence longer than any run of backticks in the selection.
    const fence = "`".repeat(Math.max(3, ...(text.match(/`+/g) ?? []).map((run) => run.length + 1)));
    const message =
      `${question.trim().slice(0, 4000) || tr("Explain this code.")}\n\n` +
      tr("Selected from {path}, lines {from}-{to}:\n{fence}\n{text}\n{fence5}", { path: path, from: from, to: to, fence: fence, text: text, fence5: fence });
    if (!onAsk) window.dispatchEvent(new CustomEvent(ASK_AI, { detail: message }));
    else if (!(await onAsk(message))) return setError(tr("Open this task in the main Plenum window, then ask again."));
    setError("");
    setQuestion("");
  }

  async function copyPath() {
    try {
      await navigator.clipboard.writeText(path);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError(tr("Could not copy the path."));
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-1 gap-y-1 text-sm sm:gap-x-2">
        <span className="text-muted-foreground min-w-0 shrink grow basis-24 truncate font-mono text-xs" title={path}>{path}</span>
        <Button type="button" size="sm" variant="ghost" className="max-sm:px-1.5" onClick={() => void copyPath()}>
          {copied ? <T k={"Copied"} /> : <T k={"Copy path"} />}
        </Button>
        {committed !== undefined && (
          <Button
            type="button" size="sm" variant={diff ? "secondary" : "ghost"} aria-pressed={diff}
            title={tr("Compare with the last commit")} onClick={() => setDiff(!diff)}
          >
            <T k="Diff" />
          </Button>
        )}
        {formattable && (
          <Button
            type="button" size="sm" variant="ghost" className="max-sm:px-1.5" title={SHORTCUTS.format.label}
            disabled={formatting} onClick={() => void format()}
          >
            {formatting ? <T k={"Formatting…"} /> : <T k={"Format"} />}
          </Button>
        )}
        <Button
          type="button" size="sm" variant="outline" title={SHORTCUTS.save.label}
          disabled={!dirty} onClick={() => actions.current?.save()}
        >
          <T k="Save" />
        </Button>
      </div>
      {SUPPORTED.test(path) && !notice && (
        <Intelligence
          projectId={projectId} scope={scope} path={path} view={view} loaded={loaded} configure={configure}
          unsaved={unsaved} onOpen={onOpen} focused={focused}
        />
      )}
      {conflict && (
        <div role="alert" className="border-destructive flex flex-wrap items-center gap-2 rounded-md border p-2 text-sm">
          <span><T k="This file changed in the sandbox since you opened it." /></span>
          <Button type="button" size="sm" variant="outline" onClick={() => actions.current?.reload()}>
            <T k="Reload and lose my edits" />
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => actions.current?.save(true)}>
            <T k="Overwrite" />
          </Button>
        </div>
      )}
      {error && <p role="alert" className="text-destructive text-sm">{tr(error)}</p>}
      {notice && <p className="text-muted-foreground text-sm">{notice}</p>}
      <div ref={host} className="min-h-0 flex-1 overflow-hidden rounded-md border empty:hidden" />
      {selection && (
        <form onSubmit={ask} className="flex gap-2">
          <input
            aria-label={tr("Question about the selection")} placeholder={tr("Question (optional)")}
            value={question} onChange={(e) => setQuestion(e.target.value)}
            className="min-w-0 grow rounded-md border px-2 text-sm"
          />
          <Button type="submit" size="sm"><T k="Ask AI about lines {from}-{to}" v={{ from: selection.from, to: selection.to }} /></Button>
        </form>
      )}
    </div>
  );
}
