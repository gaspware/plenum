"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { splitCode } from "@/lib/ui/chat";
import { findMentions } from "@/lib/ui/file-mentions";

export function CopyButton({ text, className }: { text: string; className?: string }) {
  const [label, setLabel] = useState("Copy");
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setLabel("Copied");
    } catch {
      setLabel("Could not copy");
    }
    setTimeout(() => setLabel("Copy"), 2000);
  }
  return (
    <Button type="button" size="sm" variant="ghost" className={className} onClick={() => void copy()}>
      {label}
    </Button>
  );
}

export type FileLinks = { paths: string[]; onOpen: (path: string) => void };

/** Mentioned files open in the editor. */
function Prose({ text, files }: { text: string; files?: FileLinks }) {
  const found = files ? findMentions(text, files.paths) : [];
  const parts = found.flatMap(({ start, end, path }, i) => {
    const before = text.slice(found[i - 1]?.end ?? 0, start);
    return [
      before,
      <button key={start} type="button" title={`Open ${path}`} onClick={() => files!.onOpen(path)}
        className="bg-background min-h-0! rounded border px-1 text-left font-mono text-[0.9em] break-all underline-offset-2 hover:underline">
        {text.slice(start, end)}
      </button>,
    ];
  });
  return <p className="break-words whitespace-pre-wrap">{parts}{text.slice(found.at(-1)?.end ?? 0)}</p>;
}

/** A message as written, with fenced code set apart and copyable. */
export function MessageText({ text, files }: { text: string; files?: FileLinks }) {
  return splitCode(text).map((part, i) =>
    part.code ? (
      <div key={i} className="bg-muted my-2 rounded-md border">
        <div className="flex justify-end"><CopyButton text={part.text} /></div>
        <pre className="overflow-x-auto px-3 pb-3 font-mono text-xs">{part.text}</pre>
      </div>
    ) : (
      <Prose key={i} text={part.text} files={files} />
    ),
  );
}
