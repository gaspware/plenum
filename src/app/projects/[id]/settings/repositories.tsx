"use client";

import { useCallback, useEffect, useState } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Card } from "@/components/page";
import { Button } from "@/components/ui/button";
import { problem } from "@/lib/ui/problem";

type Listed = {
  repositories: { id: string; repository: string; dir: string }[];
  available?: { id: number; fullName: string }[];
};

export function Repositories({ projectId, main }: { projectId: string; main: string }) {
  const tr = useT();
  const [listed, setListed] = useState<Listed>();
  const [picked, setPicked] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const url = `/api/projects/${projectId}/repositories`;

  const load = useCallback(async () => {
    const response = await fetch(`${url}?available`).catch(() => null);
    if (response?.ok) setListed(await response.json());
    else setError(await problem(response, tr("Could not load the repositories")));
  }, [url, tr]);
  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  async function change(target: string, init: RequestInit) {
    setBusy(true);
    setError("");
    const response = await fetch(target, init).catch(() => null);
    if (!response?.ok) setError(await problem(response, tr("Could not change the repositories")));
    setPicked("");
    await load();
    setBusy(false);
  }

  return (
    <Card id="repositories" className="scroll-mt-4 space-y-3 text-sm">
      <h2 className="text-base font-semibold"><T k="Other repositories" /></h2>
      <p>
        <T k="Tasks can change these together with {main}. Each is in <0>_repos/</0>, on the task’s branch, and gets its own commits and pull request. People you share the project with need access to them too." v={{ main: main }} c={[<code key="0" />]} />
      </p>
      {listed?.repositories.map((r) => (
        <div key={r.id} className="flex flex-wrap items-center justify-between gap-2">
          <span className="break-all">{r.repository} <code className="text-muted-foreground"><T k="_repos/{dir}" v={{ dir: r.dir }} /></code></span>
          <Button
            type="button" variant="outline" size="sm" disabled={busy}
            onClick={() => {
              if (!window.confirm(tr("Remove {repository}? Uncommitted and unpushed work in it is deleted from every task.", { repository: r.repository }))) return;
              void change(`${url}?repository=${r.id}`, { method: "DELETE" });
            }}
          >
            <T k="Remove" />
          </Button>
        </div>
      ))}
      {error && <p role="alert" className="text-destructive">{tr(error)}</p>}
      <div className="flex flex-wrap gap-2">
        <select
          aria-label={tr("Repository to add")} value={picked} disabled={busy} onChange={(e) => setPicked(e.target.value)}
          className="bg-background min-w-0 flex-1 rounded-md border p-2"
        >
          <option value="">{tr("Choose a repository…")}</option>
          {listed?.available?.map((r) => <option key={r.id} value={r.id}>{r.fullName}</option>)}
        </select>
        <Button
          type="button" variant="outline" disabled={busy || !picked}
          onClick={() => void change(url, {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ repositoryId: Number(picked) }),
          })}
        >
          <T k="Add" />
        </Button>
      </div>
    </Card>
  );
}
