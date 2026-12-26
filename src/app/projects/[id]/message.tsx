"use client";

import { useState } from "react";
import Markdown from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { findMentions } from "@/lib/ui/file-mentions";

export function CopyButton({ text, className }: { text: string; className?: string }) {
  const tr = useT();
  const [label, setLabel] = useState(tr("Copy"));
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setLabel(tr("Copied"));
    } catch {
      setLabel(tr("Could not copy"));
    }
    setTimeout(() => setLabel(tr("Copy")), 2000);
  }
  return (
    <Button type="button" size="sm" variant="ghost" className={className} onClick={() => void copy()}>
      {label}
    </Button>
  );
}

export type FileLinks = { paths: string[]; onOpen: (path: string) => void };

/** Turns mentioned files into links that the renderer draws as buttons. Code is left alone. */
function fileMentions(paths: string[]) {
  type Node = { type: string; value?: string; url?: string; children?: Node[] };
  return () => function walk(node: Node) {
    if (!node.children || node.type === "link") return;
    node.children = node.children.flatMap((child) => {
      if (child.type !== "text") {
        walk(child);
        return [child];
      }
      const text = child.value!;
      const found = findMentions(text, paths);
      const parts = found.flatMap(({ start, end, path }, i): Node[] => [
        { type: "text", value: text.slice(found[i - 1]?.end ?? 0, start) },
        { type: "link", url: `${FILE}${encodeURIComponent(path)}`, children: [{ type: "text", value: text.slice(start, end) }] },
      ]);
      return found.length ? [...parts, { type: "text", value: text.slice(found.at(-1)!.end) }] : [child];
    });
  };
}

const FILE = "#plenum-file:";

/** A message as Markdown. Raw HTML in it shows as text, and images are links, so nothing loads by itself. */
export function MessageText({ text, files }: { text: string; files?: FileLinks }) {
  const tr = useT();
  return (
    <div className="markdown break-words">
      <Markdown
        remarkPlugins={[remarkGfm, remarkBreaks, ...(files ? [fileMentions(files.paths)] : [])]}
        components={{
          a({ href, children }) {
            if (href?.startsWith(FILE)) {
              const path = decodeURIComponent(href.slice(FILE.length));
              return (
                <button type="button" title={tr("Open {path}", { path: path })} onClick={() => files?.onOpen(path)}
                  className="bg-background min-h-0! rounded border px-1 text-left font-mono text-[0.9em] break-all underline-offset-2 hover:underline">
                  {children}
                </button>
              );
            }
            return <a href={href} target="_blank" rel="noreferrer">{children}</a>;
          },
          img: ({ src, alt }) => (
            <a href={typeof src === "string" ? src : undefined} target="_blank" rel="noreferrer">{alt || <T k={"image"} />}</a>
          ),
          pre({ node, children }) {
            const code = node?.children[0];
            const source = code?.type === "element" && code.children[0]?.type === "text" ? code.children[0].value : "";
            return (
              <div className="bg-muted my-2 rounded-md border">
                <div className="flex justify-end"><CopyButton text={source.replace(/\n$/, "")} /></div>
                <pre className="overflow-x-auto px-3 pb-3 font-mono text-xs">{children}</pre>
              </div>
            );
          },
          table: ({ children }) => <div className="overflow-x-auto"><table>{children}</table></div>,
        }}
      >
        {text}
      </Markdown>
    </div>
  );
}
