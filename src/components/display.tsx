import { T } from "@/lib/i18n/client";
import { MessageText } from "@/app/projects/[id]/message";
import type { Block } from "@/lib/display/shared";

/** Before anything from the file: no scripts, no requests. The frame's sandbox is the other half. */
const FRAME_HEAD =
  '<!doctype html><meta charset="utf-8">' +
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">` +
  "<style>body{margin:8px;font:13px sans-serif;background:#fff;color:#111}" +
  "table{border-collapse:collapse}td,th{border:1px solid #ddd;padding:2px 8px;text-align:right}img{max-width:100%}</style>";

function View({ block, name }: { block: Block; name: string }) {
  switch (block.kind) {
    case "image":
      // A data: URL from the run, which next/image has nothing to do for.
      // eslint-disable-next-line @next/next/no-img-element
      return <img src={block.src} alt={name} className="max-w-full rounded-md border bg-white" />;
    case "html":
      return <iframe sandbox="" srcDoc={FRAME_HEAD + block.html} title={name} className="h-64 w-full resize-y rounded-md border bg-white" />;
    case "markdown":
      return <MessageText text={block.text} />;
    case "text":
    case "code":
      return (
        <pre className={`max-h-64 overflow-auto rounded-md p-2 font-mono text-xs ${block.kind === "code" ? "bg-muted" : "border"}`}>
          {block.text}
        </pre>
      );
    case "table":
      return (
        <div>
          <div className="max-h-80 overflow-auto rounded-md border">
            <table className="w-full text-xs">
              <thead className="bg-muted sticky top-0">
                <tr>{block.columns.map((column, i) => <th key={i} className="px-2 py-1 text-left font-medium">{column}</th>)}</tr>
              </thead>
              <tbody className="divide-y">
                {block.rows.map((row, i) => (
                  <tr key={i}>{row.map((cell, j) => <td key={j} className="px-2 py-1 align-top">{cell}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
          {block.total > block.rows.length && (
            <p className="text-muted-foreground text-xs"><T k="First {length} of {total} rows." v={{ length: block.rows.length, total: block.total }} /></p>
          )}
        </div>
      );
  }
}

/** A file an agent showed the user. */
export function Display({ path, blocks }: { path: string; blocks: Block[] }) {
  return (
    <figure className="space-y-2">
      <figcaption className="text-muted-foreground truncate text-xs">{path}</figcaption>
      {blocks.map((block, i) => <View key={i} block={block} name={path} />)}
    </figure>
  );
}
