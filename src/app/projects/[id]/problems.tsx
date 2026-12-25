"use client";

import { useState } from "react";

import { T, useT } from "@/lib/i18n/client";
import { useCommands } from "@/lib/ui/commands";
import { useProblems } from "@/lib/ui/problems";

import type { Place } from "./search";

const ICONS = { error: ["✕", "text-destructive"], warning: ["▲", "text-amber-700 dark:text-amber-400"], info: ["●", "text-muted-foreground"] };

/** The problems in the open files, shown once something is checking them. */
export function Problems({ checkout, onOpen }: { checkout: string; onOpen: (path: string, place: Place) => void }) {
  const tr = useT();
  const files = useProblems(checkout);
  const [shown, setShown] = useState(false);
  const rows = Object.entries(files).sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([path, problems]) => problems.map((problem) => ({ path, ...problem })));
  const count = (severity: string) => rows.filter((row) => row.severity === severity).length;
  const checking = Object.keys(files).length > 0;
  useCommands(() => (checking ? [{ title: shown ? tr("Hide problems") : tr("Show problems"), run: () => setShown(!shown) }] : []));
  if (!checking) return null;

  const errors = count("error");
  const warnings = count("warning");
  const summary = [
    errors && `${errors} ${errors === 1 ? "error" : "errors"}`,
    warnings && `${warnings} ${warnings === 1 ? "warning" : "warnings"}`,
    count("info") && `${count("info")} info`,
  ].filter(Boolean).join(", ") || tr("No problems in open files");

  return (
    <div className="shrink-0 rounded-md border text-xs">
      <button type="button" aria-expanded={shown} onClick={() => setShown(!shown)} className="flex w-full items-center gap-2 px-2 py-1 text-left">
        <span aria-hidden="true">{shown ? "▾" : "▸"}</span>
        <span className="font-medium"><T k="Problems" /></span>
        <span role="status" className="text-muted-foreground">{summary}</span>
      </button>
      {shown && rows.length > 0 && (
        <ul aria-label={tr("Problems")} className="max-h-40 overflow-auto border-t">
          {rows.map((row, i) => (
            <li key={i}>
              <button
                type="button" className="hover:bg-muted flex w-full items-start gap-2 px-2 py-1 text-left"
                onClick={() => onOpen(row.path, { line: row.line, column: row.column, length: row.length })}
              >
                <span role="img" aria-label={row.severity} className={ICONS[row.severity][1]}>{ICONS[row.severity][0]}</span>
                <span className="min-w-0 grow break-words">{row.message}</span>
                <span className="text-muted-foreground shrink-0 font-mono">{row.path.slice(row.path.lastIndexOf("/") + 1)}:{row.line}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
