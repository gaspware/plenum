"use client";

/** Code intelligence for one open TypeScript, JavaScript or Python file; see src/lib/lsp/server.ts. */
import { autocompletion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { forceLinting, linter, lintGutter, type Diagnostic as Mark } from "@codemirror/lint";
import { Prec, StateEffect, type Extension, type Text } from "@codemirror/state";
import { hoverTooltip, keymap } from "@codemirror/view";
import { EditorView } from "codemirror";
import { useEffect, useRef, useState, type FormEvent, type RefObject } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { FILES_CHANGED } from "@/lib/files/signals";
import type { Completion, Diagnostic, Location } from "@/lib/lsp/server";
import { useCommands } from "@/lib/ui/commands";
import { setProblems } from "@/lib/ui/problems";
import { scoped } from "@/lib/ui/scope";
import { useStored, writeStored } from "@/lib/ui/stored";

import type { Place } from "./search";

export const SUPPORTED = /\.([cm]?[jt]s|[jt]sx|pyi?)$/i;

/** The protocol's completion kinds, as the icons CodeMirror has. */
const ICONS: Record<number, string> = {
  2: "method", 3: "function", 4: "function", 5: "property", 6: "variable", 7: "class", 8: "interface",
  9: "namespace", 10: "property", 13: "enum", 14: "keyword", 20: "constant", 21: "constant", 22: "class", 25: "type",
};

const recheck = StateEffect.define<null>();

const positionAt = (doc: Text, at: number) => {
  const line = doc.lineAt(at);
  return { line: line.number - 1, character: at - line.from };
};
const offsetAt = (doc: Text, { line, character }: { line: number; character: number }) => {
  const found = doc.line(Math.min(line + 1, doc.lines));
  return Math.min(found.from + character, found.to);
};

type Props = {
  projectId: string; scope: string; path: string;
  view: RefObject<EditorView | null>;
  /** Changes whenever the view gets a new state, which drops the extensions. */
  loaded: number;
  configure: (view: EditorView, extensions: Extension) => void;
  /** Files with unsaved edits. */
  unsaved: string[];
  onOpen: (path: string, place: Place) => void;
  /** Offers its commands. */
  focused: boolean;
};

export function Intelligence({ projectId, scope, path, view, loaded, configure, unsaved, onOpen, focused }: Props) {
  const tr = useT();
  // Each language is switched on by itself, as each server takes memory of its own.
  const python = /\.pyi?$/i.test(path);
  const language = python ? "Python" : "TypeScript";
  const key = `plenum:lsp${python ? "-py" : ""}:${projectId}`;
  const enabled = useStored(key, false);
  const [busy, setBusy] = useState("");
  /** What an action came to, and what is wrong with the server; background answers only clear the latter. */
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState("");
  const [outdated, setOutdated] = useState(false);
  const [references, setReferences] = useState<Location[]>();
  const [renaming, setRenaming] = useState<{ at: number; name: string }>();
  /** The latest values, for extensions that outlive a render. */
  const latest = useRef({ unsaved, onOpen });
  useEffect(() => {
    latest.current = { unsaved, onOpen };
  });
  const actions = useRef<{ definition: () => void; references: () => void; rename: () => void; apply: (name: string, at: number) => void; update: () => void }>(null);

  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    if (!enabled) {
      configure(editor, []);
      return;
    }
    let closed = false;
    let ready = false;
    const url = scoped(`/api/projects/${projectId}/lsp`, scope);
    const post = (body: object) =>
      fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

    /** Returns null after saying what went wrong, through `report`. */
    async function ask<T>(kind: string, target: EditorView, at: number, more?: object, report = setProblem): Promise<T | null> {
      const { doc } = target.state;
      const response = await post({ kind, path, text: target.state.sliceDoc(), position: positionAt(doc, at), ...more })
        .catch(() => null);
      if (closed) return null;
      if (!response?.ok) {
        const text = response ? await response.text() : tr("Could not reach the server.");
        setOutdated(response?.status === 412);
        report(text);
        return null;
      }
      ready = true;
      setOutdated(false);
      setProblem("");
      return (await response.json()) as T;
    }

    async function complete(context: CompletionContext): Promise<CompletionResult | null> {
      const word = context.matchBefore(/[\w$]*/);
      const from = word?.from ?? context.pos;
      const afterDot = context.state.sliceDoc(Math.max(0, from - 1), from) === ".";
      if (!context.view || (!context.explicit && from === context.pos && !afterDot)) return null;
      const result = await ask<{ items: Completion[]; complete: boolean }>("completion", context.view, context.pos);
      if (!result || context.aborted) return null;
      return {
        from,
        options: result.items.map((item, i) => ({
          label: item.label, detail: item.detail, type: ICONS[item.kind ?? 0] ?? "text",
          // Keeps the server's order among equally good matches.
          boost: -i / 100,
        })),
        validFor: result.complete ? /^[\w$]*$/ : undefined,
      };
    }

    const hover = hoverTooltip(async (target, at) => {
      const result = await ask<{ text: string }>("hover", target, at);
      if (!result?.text) return null;
      return {
        pos: at,
        above: true,
        create() {
          const dom = document.createElement("div");
          dom.className = "max-h-60 max-w-[min(36rem,90vw)] overflow-auto whitespace-pre-wrap p-2 font-mono text-xs";
          dom.textContent = result.text;
          return { dom };
        },
      };
    });

    const problems = linter(
      async (target) => {
        if (!ready) setBusy(tr("Starting {language}…", { language: language }));
        const result = await ask<{ diagnostics: Diagnostic[] }>("diagnostics", target, 0);
        if (!closed) setBusy("");
        const { doc } = target.state;
        const marks = (result?.diagnostics ?? []).map((item): Mark => ({
          from: offsetAt(doc, item.start),
          to: Math.max(offsetAt(doc, item.start), offsetAt(doc, item.end)),
          severity: item.severity === 1 ? "error" : item.severity === 2 ? "warning" : "info",
          message: item.message,
        }));
        if (result && !closed) {
          setProblems(`${projectId}:${scope}`, path, marks.map((mark) => {
            const line = doc.lineAt(mark.from);
            return {
              line: line.number, column: mark.from - line.from, length: mark.to - mark.from,
              severity: mark.severity as "error" | "warning" | "info", message: mark.message,
            };
          }));
        }
        return marks;
      },
      { delay: 600, needsRefresh: (update) => update.transactions.some((t) => t.effects.some((e) => e.is(recheck))) },
    );

    async function navigate<T>(label: string, kind: string, more?: object, at?: number) {
      const target = view.current;
      if (!target) return null;
      setBusy(label);
      setReferences(undefined);
      setMessage("");
      const result = await ask<T>(kind, target, at ?? target.state.selection.main.head, more, setMessage);
      if (!closed) setBusy("");
      return result;
    }
    const open = (found: Location) =>
      latest.current.onOpen(found.path, { line: found.line + 1, column: found.character, length: found.length });
    const nothing = (outside: boolean) =>
      setMessage(outside ? tr("That is outside the project's files.") : tr("Nothing found here."));

    async function definition() {
      const result = await navigate<{ locations: Location[]; outside: boolean }>(tr("Finding the definition…"), "definition");
      if (!result) return;
      if (result.locations.length === 1) return open(result.locations[0]);
      if (result.locations.length) return setReferences(result.locations);
      nothing(result.outside);
    }
    async function findReferences() {
      const result = await navigate<{ locations: Location[]; outside: boolean }>(tr("Finding references…"), "references");
      if (!result) return;
      if (result.locations.length) return setReferences(result.locations);
      nothing(result.outside);
    }
    function rename() {
      const target = view.current;
      if (!target) return;
      const { head } = target.state.selection.main;
      const word = target.state.wordAt(head);
      if (!word) return setMessage(tr("Put the cursor on a name first."));
      setMessage("");
      setRenaming({ at: head, name: target.state.sliceDoc(word.from, word.to) });
    }
    async function apply(newName: string, at: number) {
      const result = await navigate<{ renamed: string[] }>(tr("Renaming…"), "rename", { newName, unsaved: latest.current.unsaved }, at);
      if (!result || closed) return;
      setRenaming(undefined);
      setMessage(tr("Renamed in {a0}.", { a0: result.renamed.length === 1 ? "1 file" : `${result.renamed.length} files` }));
      window.dispatchEvent(new Event(FILES_CHANGED));
    }
    async function update() {
      if (!window.confirm(tr("Update the sandbox? Your files stay, and open terminals restart."))) return;
      setBusy(tr("Updating the sandbox…"));
      const response = await post({ kind: "update" }).catch(() => null);
      if (closed) return;
      setBusy("");
      if (!response?.ok) return setMessage(response ? await response.text() : tr("Could not reach the server."));
      setOutdated(false);
      setProblem("");
      check();
    }
    function check() {
      const target = view.current;
      if (!target) return;
      target.dispatch({ effects: recheck.of(null) });
      forceLinting(target);
    }

    actions.current = {
      definition: () => void definition(), references: () => void findReferences(), rename,
      apply: (name, at) => void apply(name, at), update: () => void update(),
    };
    const run = (action: () => void) => () => (action(), true);
    configure(editor, [
      autocompletion({ override: [complete] }),
      hover,
      problems,
      lintGutter(),
      Prec.high(keymap.of([
        { key: "F12", run: run(() => void definition()) },
        { key: "Shift-F12", run: run(() => void findReferences()) },
        { key: "F2", run: run(rename) },
      ])),
      Prec.high(EditorView.domEventHandlers({
        mousedown(event, target) {
          const at = target.posAtCoords({ x: event.clientX, y: event.clientY });
          if (event.button !== 0 || !(event.ctrlKey || event.metaKey) || at === null) return false;
          event.preventDefault();
          target.dispatch({ selection: { anchor: at } });
          void definition();
          return true;
        },
      })),
    ]);
    check();
    window.addEventListener(FILES_CHANGED, check);
    return () => {
      closed = true;
      window.removeEventListener(FILES_CHANGED, check);
      // Unsaved text must not stay with the server after the editor lets go of it.
      void post({ kind: "close", path }).catch(() => {});
      setProblems(`${projectId}:${scope}`, path, null);
      setBusy("");
      setMessage("");
      setProblem("");
      setOutdated(false);
      setReferences(undefined);
      setRenaming(undefined);
    };
  }, [enabled, loaded, projectId, scope, path, view, configure, language, tr]);

  useCommands(() => (focused ? [
    { title: `${language} ${enabled ? "off" : "on"}`, run: () => writeStored(key, !enabled) },
    ...(enabled ? [
      { title: tr("Go to definition"), keys: "F12", run: () => actions.current?.definition() },
      { title: tr("Find references"), keys: "Shift+F12", run: () => actions.current?.references() },
      { title: tr("Rename symbol"), keys: "F2", run: () => actions.current?.rename() },
    ] : []),
  ] : []));

  function submit(event: FormEvent) {
    event.preventDefault();
    if (renaming) actions.current?.apply(renaming.name, renaming.at);
  }

  return (
    <div className="flex shrink-0 flex-col gap-2 text-sm">
      <div className="flex flex-wrap items-center gap-1 sm:gap-2">
        <Button
          type="button" size="sm" variant={enabled ? "secondary" : "outline"} aria-pressed={enabled} className="max-sm:px-1.5"
          title={tr("Code intelligence for {a0}: errors, completion and navigation. Uses up to {a1} MB in the sandbox.", { a0: python ? "Python" : "TypeScript and JavaScript", a1: python ? "a few hundred" : "500" })}
          onClick={() => writeStored(key, !enabled)}
        >
          {language} {enabled ? <T k={"on"} /> : <T k={"off"} />}
        </Button>
        {enabled && (
          <>
            <Button type="button" size="sm" variant="ghost" className="max-sm:px-1.5" title={tr("F12, or Ctrl+click")} onClick={() => actions.current?.definition()}><T k="Definition" /></Button>
            <Button type="button" size="sm" variant="ghost" className="max-sm:px-1.5" title={tr("Shift+F12")} onClick={() => actions.current?.references()}><T k="References" /></Button>
            <Button type="button" size="sm" variant="ghost" className="max-sm:px-1.5" title="F2" onClick={() => actions.current?.rename()}><T k="Rename" /></Button>
          </>
        )}
        {busy && <span role="status" className="text-muted-foreground text-xs">{busy}</span>}
      </div>
      {(message || problem) && (
        <div role="status" className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
          <span>{message || problem}</span>
          {outdated && <Button type="button" size="sm" variant="outline" onClick={() => actions.current?.update()}><T k="Update sandbox" /></Button>}
        </div>
      )}
      {renaming && (
        <form onSubmit={submit} className="flex gap-2" onKeyDown={(e) => e.key === "Escape" && setRenaming(undefined)}>
          <input
            autoFocus aria-label={tr("New name")} value={renaming.name} onFocus={(e) => e.target.select()}
            onChange={(e) => setRenaming({ ...renaming, name: e.target.value })}
            className="min-w-0 grow rounded-md border px-2 font-mono text-xs"
          />
          <Button type="submit" size="sm" disabled={!renaming.name.trim() || Boolean(busy)}><T k="Rename everywhere" /></Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setRenaming(undefined)}><T k="Cancel" /></Button>
        </form>
      )}
      {references && (
        <div className="rounded-md border">
          <div className="flex items-center justify-between border-b px-2 text-xs">
            <span>{references.length === 1 ? <T k={"1 reference"} /> : tr("{length} references", { length: references.length })}</span>
            <Button type="button" size="sm" variant="ghost" onClick={() => setReferences(undefined)}><T k="Close" /></Button>
          </div>
          <ul aria-label={tr("References")} className="max-h-40 overflow-auto">
            {references.map((found) => (
              <li key={`${found.path}:${found.line}:${found.character}`}>
                <button
                  type="button" className="hover:bg-muted flex w-full gap-2 px-2 py-1 text-left font-mono text-xs"
                  onClick={() => onOpen(found.path, { line: found.line + 1, column: found.character, length: found.length })}
                >
                  <span className="text-muted-foreground shrink-0">{found.path}:{found.line + 1}</span>
                  <span className="truncate">{found.preview}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
