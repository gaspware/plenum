"use client";

import { Chunk, unifiedMergeView } from "@codemirror/merge";
import { RangeSet, StateField, Text, type Extension } from "@codemirror/state";
import { gutter, GutterMarker } from "@codemirror/view";

import type { Mark } from "@/lib/files/git";

const NAMES: Record<Mark, [string, string]> = {
  M: ["Modified", "text-amber-700 dark:text-amber-400"],
  R: ["Renamed", "text-sky-700 dark:text-sky-400"],
  A: ["Added", "text-green-700 dark:text-green-400"],
  U: ["Untracked", "text-green-700 dark:text-green-400"],
  D: ["Deleted", "text-red-700 dark:text-red-400"],
  "!": ["Conflict", "text-red-700 dark:text-red-400"],
};

export function GitMark({ mark }: { mark: Mark }) {
  const [name, color] = NAMES[mark];
  return <span title={name} aria-label={name} role="img" className={`shrink-0 px-1 font-mono text-xs ${color}`}>{mark}</span>;
}

class Bar extends GutterMarker {
  constructor(readonly kind: "added" | "modified" | "deleted") {
    super();
  }
  eq(other: Bar) {
    return other.kind === this.kind;
  }
  toDOM() {
    const bar = document.createElement("div");
    bar.className = `cm-git cm-git-${this.kind}`;
    bar.title = `${this.kind[0].toUpperCase()}${this.kind.slice(1)} since the last commit`;
    return bar;
  }
}
const BARS = { added: new Bar("added"), modified: new Bar("modified"), deleted: new Bar("deleted") };

/** A gutter that marks the lines that differ from `original`. */
function changedLines(original: Text): Extension {
  const marks = (chunks: readonly Chunk[], doc: Text) => {
    const found = [];
    for (const chunk of chunks) {
      if (chunk.fromB === chunk.toB) {
        found.push(BARS.deleted.range(doc.lineAt(Math.min(chunk.fromB, doc.length)).from));
        continue;
      }
      const kind = chunk.fromA === chunk.toA ? BARS.added : BARS.modified;
      const last = doc.lineAt(Math.min(chunk.endB, doc.length)).number;
      for (let n = doc.lineAt(chunk.fromB).number; n <= last; n++) found.push(kind.range(doc.line(n).from));
    }
    return RangeSet.of(found);
  };
  const field = StateField.define({
    create(state) {
      const chunks = Chunk.build(original, state.doc);
      return { chunks, marks: marks(chunks, state.doc) };
    },
    update(value, transaction) {
      if (!transaction.docChanged) return value;
      const doc = transaction.state.doc;
      const chunks = Chunk.updateB(value.chunks, original, doc, transaction.changes);
      return { chunks, marks: marks(chunks, doc) };
    },
  });
  return [field, gutter({ class: "cm-git-gutter", markers: (view) => view.state.field(field).marks })];
}

/** The gutter markers, or the whole diff with removed lines shown in place. */
export function gitExtension(committed: string, diff: boolean): Extension {
  const original = Text.of(committed.split(/\r\n|\r|\n/));
  return diff
    ? unifiedMergeView({ original, mergeControls: false, collapseUnchanged: { margin: 3, minSize: 4 } })
    : changedLines(original);
}
