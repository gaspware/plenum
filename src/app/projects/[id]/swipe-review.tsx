"use client";

/** The changes one file at a time, for a phone: swipe right when a file is fine, left when it needs work. */
import { useRef, useState, type PointerEvent } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { fileDiffs, reviewMessage } from "@/lib/ui/diff";

const SWIPE = 80;

const color = (line: string) =>
  line.startsWith("@@") ? "text-muted-foreground"
    : line.startsWith("+") && !line.startsWith("+++") ? "bg-green-500/10 text-green-700 dark:text-green-400"
      : line.startsWith("-") && !line.startsWith("---") ? "bg-destructive/10 text-destructive" : "";

/** `onAsk` is missing where there is no agent to write to. */
export function SwipeReview({ diff, onClose, onAsk }: { diff: string; onClose: () => void; onAsk?: (text: string) => void }) {
  const tr = useT();
  const files = fileDiffs(diff);
  const [verdicts, setVerdicts] = useState<boolean[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [drag, setDrag] = useState(0);
  const start = useRef<number>(null);
  const at = verdicts.length;
  const file = files[at];
  const flagged = files.filter((_, i) => verdicts[i] === false);

  const decide = (fine: boolean) => {
    setVerdicts((all) => [...all, fine]);
    setDrag(0);
  };
  const end = (event: PointerEvent) => {
    if (start.current === null) return;
    const moved = event.clientX - start.current;
    start.current = null;
    if (Math.abs(moved) >= SWIPE) decide(moved > 0);
    else setDrag(0);
  };

  return (
    <dialog
      ref={(box) => { if (box && !box.open) box.showModal(); }} onClose={onClose} aria-label={tr("Review changes")}
      className="bg-background text-foreground m-0 flex h-dvh max-h-none w-screen max-w-none flex-col gap-2 p-3"
    >
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="font-medium">{file ? tr("File {a0} of {length}", { a0: at + 1, length: files.length }) : <T k={"Reviewed"} />}</span>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}><T k="Close" /></Button>
      </div>
      {file ? (
        <>
          <div
            key={at}
            // Sideways movement is ours; up and down still scrolls.
            className="min-h-0 flex-1 touch-pan-y overflow-y-auto rounded-xl border select-none"
            style={{ transform: `translateX(${drag}px) rotate(${drag / 40}deg)` }}
            onPointerDown={(e) => { start.current = e.clientX; e.currentTarget.setPointerCapture(e.pointerId); }}
            onPointerMove={(e) => { if (start.current !== null) setDrag(e.clientX - start.current); }}
            onPointerUp={end}
            onPointerCancel={() => { start.current = null; setDrag(0); }}
          >
            <p className="bg-card sticky top-0 border-b p-2 font-mono text-xs font-semibold break-all">
              {file.path}
              {Math.abs(drag) >= SWIPE && <span className="ml-2">{drag > 0 ? <T k={"✓ Looks good"} /> : <T k={"✎ Needs work"} />}</span>}
            </p>
            <pre className="p-2 text-xs break-all whitespace-pre-wrap">
              {file.lines.map((line, i) => <div key={i} className={color(line)}>{line || " "}</div>)}
            </pre>
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="outline" className="flex-1" onClick={() => decide(false)}><T k="← Needs work" /></Button>
            <Button type="button" variant="outline" disabled={!at} onClick={() => setVerdicts((all) => all.slice(0, -1))}><T k="Back" /></Button>
            <Button type="button" className="flex-1" onClick={() => decide(true)}><T k="Looks good →" /></Button>
          </div>
        </>
      ) : (
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto text-sm">
          <p><T k="{a0} of {length} {a2} good." v={{ a0: files.length - flagged.length, length: files.length, a2: files.length === 1 ? tr("file looks") : tr("files look") }} /></p>
          {flagged.map((f) => (
            <label key={f.path} className="block space-y-1">
              <span className="font-mono text-xs break-all">{f.path}</span>
              {onAsk && (
                <textarea
                  rows={2} placeholder={tr("What should change?")} value={notes[f.path] ?? ""}
                  onChange={(e) => setNotes({ ...notes, [f.path]: e.target.value })} className="block w-full rounded-md border p-2"
                />
              )}
            </label>
          ))}
          <div className="flex flex-wrap gap-2">
            {onAsk && flagged.length > 0 && (
              <Button type="button" onClick={() => onAsk(reviewMessage(flagged.map((f) => ({ path: f.path, note: notes[f.path] }))))}>
                <T k="Write to the agent" />
              </Button>
            )}
            <Button type="button" variant="outline" onClick={() => setVerdicts((all) => all.slice(0, -1))}><T k="Back" /></Button>
            <Button type="button" variant="outline" onClick={onClose}><T k="Done" /></Button>
          </div>
        </div>
      )}
    </dialog>
  );
}
