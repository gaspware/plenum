"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { splitCode } from "@/lib/ui/chat";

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

/** A message as written, with fenced code set apart and copyable. */
export function MessageText({ text }: { text: string }) {
  return splitCode(text).map((part, i) =>
    part.code ? (
      <div key={i} className="bg-muted my-2 rounded-md border">
        <div className="flex justify-end"><CopyButton text={part.text} /></div>
        <pre className="overflow-x-auto px-3 pb-3 font-mono text-xs">{part.text}</pre>
      </div>
    ) : (
      <p key={i} className="break-words whitespace-pre-wrap">{part.text}</p>
    ),
  );
}
