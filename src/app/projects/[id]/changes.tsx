"use client";

import { useEffect, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { FILES_CHANGED } from "@/lib/files/signals";
import { sideBySide, type Side } from "@/lib/ui/diff";
import { problem } from "@/lib/ui/problem";
import { useStored, writeStored } from "@/lib/ui/stored";
import { scoped } from "@/lib/ui/scope";

type Diff = { diff: string; truncated: boolean };

const lineColor = (line: string) => {
  if (line.startsWith("diff --git")) return "font-semibold";
  if (line.startsWith("@@")) return "text-muted-foreground";
  if (line.startsWith("+") && !line.startsWith("+++")) return "text-green-700 dark:text-green-400";
  if (line.startsWith("-") && !line.startsWith("---")) return "text-destructive";
  return "";
};

function Cell({ side, color }: { side: Side; color: string }) {
  if (!side) return <td colSpan={2} className="bg-muted/50" />;
  return (
    <>
      <td className="text-muted-foreground w-10 px-1 text-right select-none">{side.line}</td>
      <td className={`px-1 break-all whitespace-pre-wrap ${side.changed ? `bg-foreground/5 ${color}` : ""}`}>{side.text}</td>
    </>
  );
}

function SplitDiff({ diff }: { diff: string }) {
  return (
    <table className="w-full min-w-[36rem] table-fixed border-collapse font-mono text-xs">
      <colgroup>
        <col className="w-10" /><col /><col className="w-10" /><col />
      </colgroup>
      <tbody>
        {sideBySide(diff).map((row, i) =>
          "header" in row ? (
            <tr key={i}><td colSpan={4} className={`break-all ${lineColor(row.header)}`}>{row.header}</td></tr>
          ) : (
            <tr key={i} className="align-top [&>td:nth-child(2)]:border-r">
              <Cell side={row.left} color="text-destructive" />
              <Cell side={row.right} color="text-green-700 dark:text-green-400" />
            </tr>
          ),
        )}
      </tbody>
    </table>
  );
}

export function Changes({ projectId, scope, active }: { projectId: string; scope: string; active: boolean }) {
  const split = useStored("plenum:diff-split", false);
  const [changes, setChanges] = useState<Diff>();
  const [message, setMessage] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [stale, setStale] = useState(0);
  const url = scoped(`/api/projects/${projectId}/changes`, scope);

  async function request(init?: RequestInit) {
    const response = await fetch(url, init).catch(() => null);
    if (response?.ok) return response;
    setNotice(await problem(response, "Request failed"));
    return null;
  }

  async function load() {
    const response = await request();
    setChanges(response ? await response.json() : undefined);
  }

  async function act(action: () => Promise<void>) {
    setBusy(true);
    setNotice("");
    await action();
    setBusy(false);
  }

  // Loads each time the tab is opened.
  useEffect(() => {
    if (!active) return;
    let closed = false;
    void fetch(url)
      .then(async (response) => {
        if (closed) return;
        if (!response.ok) return setNotice(await problem(response, "Could not load the changes"));
        const diff = (await response.json()) as Diff;
        setNotice("");
        setChanges(diff);
      })
      .catch(async () => setNotice(await problem(null, "")));
    return () => { closed = true; };
  }, [active, url, stale]);

  // An open tab follows runs, undo and saves.
  useEffect(() => {
    const reload = () => setStale((n) => n + 1);
    window.addEventListener(FILES_CHANGED, reload);
    return () => window.removeEventListener(FILES_CHANGED, reload);
  }, []);

  const discard = () => act(async () => {
    if (!window.confirm("Discard all uncommitted changes? This cannot be undone.")) return;
    if (!(await request({ method: "DELETE" }))) return;
    window.dispatchEvent(new Event(FILES_CHANGED));
    await load();
  });

  const commit = (event: FormEvent) => {
    event.preventDefault();
    void act(async () => {
      setCommitting(true);
      const response = await request({
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message }),
      });
      setCommitting(false);
      if (!response) return;
      setNotice(`Committed ${(await response.json()).commit}. Push it from the GitHub tab.`);
      setMessage("");
      // A commit ends what can be undone.
      window.dispatchEvent(new Event(FILES_CHANGED));
      await load();
    });
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void act(load)}>Refresh</Button>
        <Button
          type="button" variant="outline" size="sm" aria-pressed={split}
          onClick={() => writeStored("plenum:diff-split", !split)}
        >
          {split ? "Unified view" : "Side-by-side view"}
        </Button>
      </div>
      {notice && <p role="status" className="text-sm whitespace-pre-wrap">{notice}</p>}
      {!changes && !notice && <p className="text-muted-foreground text-sm">Loading changes…</p>}
      {changes && !changes.diff && <p className="text-muted-foreground text-sm">No uncommitted changes. Edits by you or the agents show up here.</p>}
      {changes?.diff && (
        <>
          <div className="overflow-x-auto rounded-md border p-2">
            {split ? (
              <SplitDiff diff={changes.diff} />
            ) : (
              <pre className="text-xs">
                {changes.diff.split("\n").map((line, i) => <div key={i} className={lineColor(line)}>{line || " "}</div>)}
              </pre>
            )}
          </div>
          {changes.truncated && <p className="text-sm italic">The diff is too large to show in full.</p>}
          <form onSubmit={commit} className="flex flex-wrap items-end gap-2">
            <textarea
              aria-label="Commit message" placeholder="Commit message" required rows={2}
              value={message} onChange={(e) => setMessage(e.target.value)} className="min-w-48 grow rounded-md border p-2"
            />
            <Button type="submit" disabled={busy}>{committing ? "Committing…" : "Commit"}</Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => void discard()}>Discard</Button>
          </form>
        </>
      )}
    </div>
  );
}
