"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type RefObject } from "react";

import { msg } from "@/lib/i18n";
import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { FILES_CHANGED } from "@/lib/files/signals";
import type { FileMatches, Match, ReplaceResult, SearchResult } from "@/lib/files/search";
import { problem } from "@/lib/ui/problem";
import { scoped } from "@/lib/ui/scope";

import type { useTabs } from "./editor-tabs";

const DEBOUNCE_MS = 350;
/** As many as the server takes at once. */
const MAX_REPLACE_FILES = 200;

const TOGGLES = [
  ["matchCase", "Aa", msg("Match case")],
  ["wholeWord", "ab", msg("Whole word")],
  ["regex", ".*", msg("Regular expression")],
] as const;

type Options = { query: string; regex: boolean; matchCase: boolean; wholeWord: boolean; include: string; exclude: string };

const EMPTY: Options = { query: "", regex: false, matchCase: false, wholeWord: false, include: "", exclude: "" };

export type Place = { line: number; column: number; length: number };

type Props = {
  projectId: string; scope: string; tabs: ReturnType<typeof useTabs>;
  inputRef: RefObject<HTMLInputElement | null>;
  onReveal: (path: string, place: Place) => void;
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : word.endsWith("ch") ? "es" : "s"}`;

export function SearchPanel({ projectId, scope, tabs, inputRef, onReveal }: Props) {
  const tr = useT();
  const url = scoped(`/api/projects/${projectId}/search`, scope);
  const [options, setOptions] = useState(EMPTY);
  const [replacement, setReplacement] = useState("");
  const [replacing, setReplacing] = useState(false);
  /** The result and the options that gave it: a replace must use those, not newer typing. */
  const [result, setResult] = useState<SearchResult & { options: Options }>();
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<"" | "search" | "replace">("");
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const latest = useRef<AbortController>(null);

  const search = useCallback(async (wanted: Options) => {
    latest.current?.abort();
    const controller = (latest.current = new AbortController());
    if (!wanted.query) {
      setResult(undefined);
      setError("");
      return setBusy("");
    }
    setBusy("search");
    const response = await fetch(url, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(wanted), signal: controller.signal,
    }).catch(() => null);
    if (controller.signal.aborted) return;
    if (response?.ok) {
      setResult({ ...((await response.json()) as SearchResult), options: wanted });
      setLeft(new Set());
      setError("");
    } else {
      setResult(undefined);
      setError(await problem(response, tr("The search failed")));
    }
    setBusy("");
  }, [url, tr]);

  useEffect(() => {
    const timer = setTimeout(() => void search(options), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [options, search]);

  const change = (next: Partial<Options>) => {
    setDone("");
    setOptions((all) => ({ ...all, ...next }));
  };

  function submit(event: FormEvent) {
    event.preventDefault();
    setDone("");
    void search(options);
  }

  const files = result?.files ?? [];
  // Unsaved edits would collide with what a replace writes.
  const chosen = files.filter((f) => !left.has(f.path) && !tabs.unsavedIn(f.path)).slice(0, MAX_REPLACE_FILES);
  const count = (list: FileMatches[]) => list.reduce((sum, f) => sum + f.matches.length, 0);
  const stale = result && result.options !== options;

  async function replace() {
    if (!result) return;
    const unlisted = result.truncated ? tr("\n\nThere are more matches than listed. Only the listed files change, in full.") : "";
    if (!window.confirm(tr("Replace in {a0}? You can review the result under Changes.{unlisted}", { a0: plural(chosen.length, "file"), unlisted: unlisted }))) return;
    setBusy("replace");
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...result.options, replacement, files: chosen.map(({ path, version }) => ({ path, version })) }),
    }).catch(() => null);
    if (!response?.ok) {
      setError(await problem(response, tr("The replace failed")));
      return setBusy("");
    }
    const { replaced, failed } = (await response.json()) as ReplaceResult;
    setDone([
      tr("Replaced in {a0}.", { a0: plural(replaced.length, "file") }),
      ...failed.map((f) => `${f.path}: ${f.reason}`),
    ].join("\n"));
    window.dispatchEvent(new Event(FILES_CHANGED));
    await search(result.options);
  }

  const field = "bg-background w-full min-w-0 rounded-md border px-2 py-1";

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 text-sm">
      <form onSubmit={submit} className="flex flex-col gap-1">
        <input
          ref={inputRef} aria-label={tr("Search")} placeholder={tr("Search in files")} value={options.query}
          onChange={(e) => change({ query: e.target.value })} autoComplete="off" spellCheck={false} className={field}
        />
        <div className="flex items-center gap-1">
          {TOGGLES.map(([key, label, name]) => (
            <button
              key={key} type="button" aria-label={tr(name)} title={tr(name)} aria-pressed={options[key]}
              onClick={() => change({ [key]: !options[key] })}
              className="aria-pressed:bg-muted aria-pressed:border-foreground min-w-8 rounded border px-1 font-mono text-xs"
            >
              {label}
            </button>
          ))}
          <button
            type="button" aria-expanded={replacing} onClick={() => setReplacing(!replacing)}
            className="text-muted-foreground ml-auto underline"
          >
            <T k="Replace" />
          </button>
        </div>
        {replacing && (
          <input
            aria-label={tr("Replace with")} placeholder={options.regex ? tr("Replace with ($1 for groups)") : tr("Replace with")}
            value={replacement} onChange={(e) => setReplacement(e.target.value)} autoComplete="off" spellCheck={false}
            className={field}
          />
        )}
        <details>
          <summary className="text-muted-foreground cursor-pointer"><T k="Which files" /></summary>
          <input
            aria-label={tr("Include files")} placeholder={tr("Include, e.g. src/**, *.ts")} value={options.include}
            onChange={(e) => change({ include: e.target.value })} spellCheck={false} className={`${field} mt-1`}
          />
          <input
            aria-label={tr("Exclude files")} placeholder={tr("Exclude, e.g. *.test.ts")} value={options.exclude}
            onChange={(e) => change({ exclude: e.target.value })} spellCheck={false} className={`${field} mt-1`}
          />
        </details>
        {/* Enter searches at once. */}
        <button type="submit" hidden />
      </form>
      {error && <p role="alert" className="text-destructive break-words whitespace-pre-wrap">{tr(error)}</p>}
      {done && <p role="status" className="break-words whitespace-pre-wrap">{done}</p>}
      {busy && <p className="text-muted-foreground">{busy === "search" ? <T k={"Searching…"} /> : <T k={"Replacing…"} />}</p>}
      {result && !busy && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="status" className="text-muted-foreground mr-auto">
            {files.length ? tr("{a0} in {a1}", { a0: plural(count(files), "match"), a1: plural(files.length, "file") }) : <T k={"No matches."} />}
            {result.truncated && <T k={" (more not shown)"} />}
          </p>
          {replacing && files.length > 0 && (
            <Button type="button" size="sm" disabled={!chosen.length || stale} onClick={() => void replace()}>
              <T k="Replace in {a0}" v={{ a0: plural(chosen.length, "file") }} />
            </Button>
          )}
        </div>
      )}
      <ul className="min-h-0 flex-1 overflow-auto">
        {files.map((file) => {
          const unsaved = tabs.unsavedIn(file.path);
          return (
            <li key={file.path}>
              <div className="flex items-center gap-1">
                {replacing && (
                  <input
                    type="checkbox" aria-label={tr("Replace in {path}", { path: file.path })} disabled={unsaved}
                    title={unsaved ? tr("Save this file to include it") : undefined}
                    checked={!unsaved && !left.has(file.path)}
                    onChange={(e) => {
                      const next = new Set(left);
                      if (e.target.checked) next.delete(file.path);
                      else next.add(file.path);
                      setLeft(next);
                    }}
                  />
                )}
                <span className="min-w-0 grow truncate font-medium" title={file.path}>
                  {file.path.slice(file.path.lastIndexOf("/") + 1)}
                  <span className="text-muted-foreground ml-2 text-xs font-normal">
                    {file.path.slice(0, Math.max(0, file.path.lastIndexOf("/")))}
                    {unsaved && <T k={" · unsaved"} />}
                  </span>
                </span>
                <span className="bg-muted rounded px-1.5 text-xs">{file.matches.length}</span>
              </div>
              <ul>
                {file.matches.map((match, i) => (
                  <li key={i}>
                    <MatchRow
                      match={match} replacement={replacing ? replacement : undefined}
                      onClick={() => onReveal(file.path, { line: match.line, column: match.column, length: match.end - match.start })}
                    />
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function MatchRow({ match, replacement, onClick }: { match: Match; replacement?: string; onClick: () => void }) {
  const tr = useT();
  const { line, preview, start, end } = match;
  return (
    <button type="button" onClick={onClick} title={tr("Line {line}", { line: line })} className="hover:bg-muted block w-full truncate rounded px-2 text-left font-mono text-xs whitespace-pre">
      {preview.slice(0, start).trimStart()}
      <mark className={`bg-yellow-200 text-black dark:bg-yellow-700 dark:text-white ${replacement ? "line-through" : ""}`}>
        {preview.slice(start, end)}
      </mark>
      {replacement && <span className="bg-green-200 text-black dark:bg-green-800 dark:text-white">{replacement}</span>}
      {preview.slice(end)}
    </button>
  );
}
