"use client";

import { useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { FILES_CHANGED } from "@/lib/files/signals";

type Diff = { diff: string; truncated: boolean };

const lineColor = (line: string) => {
  if (line.startsWith("diff --git")) return "font-semibold";
  if (line.startsWith("@@")) return "text-muted-foreground";
  if (line.startsWith("+") && !line.startsWith("+++")) return "text-green-700 dark:text-green-400";
  if (line.startsWith("-") && !line.startsWith("---")) return "text-destructive";
  return "";
};

export function Changes({ projectId }: { projectId: string }) {
  const [changes, setChanges] = useState<Diff>();
  const [message, setMessage] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const url = `/api/projects/${projectId}/changes`;

  async function request(init?: RequestInit) {
    const response = await fetch(url, init).catch(() => null);
    if (response?.ok) return response;
    setNotice((await response?.text()) || "Request failed.");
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

  const discard = () => act(async () => {
    if (!window.confirm("Discard all uncommitted changes? This cannot be undone.")) return;
    if (!(await request({ method: "DELETE" }))) return;
    window.dispatchEvent(new Event(FILES_CHANGED));
    await load();
  });

  const commit = (event: FormEvent) => {
    event.preventDefault();
    void act(async () => {
      const response = await request({
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message }),
      });
      if (!response) return;
      setNotice(`Committed ${(await response.json()).commit}.`);
      setMessage("");
      await load();
    });
  };

  return (
    <details onToggle={(e) => { if (e.currentTarget.open) void act(load); }} className="space-y-2">
      <summary className="cursor-pointer font-medium">Changes</summary>
      <Button type="button" variant="outline" disabled={busy} onClick={() => void act(load)}>Refresh</Button>
      {notice && <p role="status" className="text-sm whitespace-pre-wrap">{notice}</p>}
      {changes && !changes.diff && <p className="text-sm">No uncommitted changes.</p>}
      {changes?.diff && (
        <>
          <pre className="max-h-96 overflow-auto rounded-md border p-2 text-xs">
            {changes.diff.split("\n").map((line, i) => <div key={i} className={lineColor(line)}>{line || " "}</div>)}
          </pre>
          {changes.truncated && <p className="text-sm italic">The diff is too large to show in full.</p>}
          <form onSubmit={commit} className="flex items-end gap-2">
            <textarea
              aria-label="Commit message" placeholder="Commit message" required rows={2}
              value={message} onChange={(e) => setMessage(e.target.value)} className="grow rounded-md border p-2"
            />
            <Button type="submit" disabled={busy}>Commit</Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => void discard()}>Discard</Button>
          </form>
        </>
      )}
    </details>
  );
}
