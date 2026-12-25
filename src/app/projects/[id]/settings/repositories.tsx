"use client";

import { useCallback, useEffect, useState } from "react";

import { Card } from "@/components/page";
import { Button } from "@/components/ui/button";
import { problem } from "@/lib/ui/problem";

type Listed = {
  repositories: { id: string; repository: string; dir: string }[];
  available?: { id: number; fullName: string }[];
};

export function Repositories({ projectId, main }: { projectId: string; main: string }) {
  const [listed, setListed] = useState<Listed>();
  const [picked, setPicked] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const url = `/api/projects/${projectId}/repositories`;

  const load = useCallback(async () => {
    const response = await fetch(`${url}?available`).catch(() => null);
    if (response?.ok) setListed(await response.json());
    else setError(await problem(response, "Could not load the repositories"));
  }, [url]);
  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  async function change(target: string, init: RequestInit) {
    setBusy(true);
    setError("");
    const response = await fetch(target, init).catch(() => null);
    if (!response?.ok) setError(await problem(response, "Could not change the repositories"));
    setPicked("");
    await load();
    setBusy(false);
  }

  return (
    <Card id="repositories" className="scroll-mt-4 space-y-3 text-sm">
      <h2 className="text-base font-semibold">Other repositories</h2>
      <p>
        Tasks can change these together with {main}. Each is in <code>_repos/</code>, on the task&apos;s branch,
        and gets its own commits and pull request. People you share the project with need access to them too.
      </p>
      {listed?.repositories.map((r) => (
        <div key={r.id} className="flex flex-wrap items-center justify-between gap-2">
          <span className="break-all">{r.repository} <code className="text-muted-foreground">_repos/{r.dir}</code></span>
          <Button
            type="button" variant="outline" size="sm" disabled={busy}
            onClick={() => {
              if (!window.confirm(`Remove ${r.repository}? Uncommitted and unpushed work in it is deleted from every task.`)) return;
              void change(`${url}?repository=${r.id}`, { method: "DELETE" });
            }}
          >
            Remove
          </Button>
        </div>
      ))}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <select
          aria-label="Repository to add" value={picked} disabled={busy} onChange={(e) => setPicked(e.target.value)}
          className="bg-background min-w-0 flex-1 rounded-md border p-2"
        >
          <option value="">Choose a repository…</option>
          {listed?.available?.map((r) => <option key={r.id} value={r.id}>{r.fullName}</option>)}
        </select>
        <Button
          type="button" variant="outline" disabled={busy || !picked}
          onClick={() => void change(url, {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ repositoryId: Number(picked) }),
          })}
        >
          Add
        </Button>
      </div>
    </Card>
  );
}
