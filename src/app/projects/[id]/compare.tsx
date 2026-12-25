"use client";

/** Starting a comparison of two models, and choosing between its results. */
import { useState } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import type { Task } from "@/lib/tasks";
import { problem } from "@/lib/ui/problem";
import { parseCommand } from "@/lib/commands";

/** In a new task: runs what is in the message box on two models. */
export function CompareStart({ projectId, models, draft, onStarted }: {
  projectId: string; models: string[]; draft: string; onStarted: (id: string) => void;
}) {
  const tr = useT();
  const [chosen, setChosen] = useState([models[0] ?? "", models[1] ?? ""]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function start() {
    setBusy(true);
    setError("");
    const { mode, text } = parseCommand(draft);
    const response = await fetch(`/api/projects/${projectId}/compare`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: text, mode, models: chosen }),
    }).catch(() => null);
    setBusy(false);
    if (!response?.ok) return setError(await problem(response, tr("Could not start the comparison")));
    onStarted(((await response.json()) as { conversationIds: string[] }).conversationIds[0]);
  }

  return (
    <details className="text-sm">
      <summary className="cursor-pointer"><T k="Compare two models" /></summary>
      <div className="mt-2 space-y-2">
        <p className="text-muted-foreground text-xs">
          <T k="Write the task below. Each model gets it in a checkout of its own, and does all of it. Text only." />
        </p>
        {chosen.map((value, i) => (
          <select
            key={i} aria-label={tr("Model {a0}", { a0: i + 1 })} value={value} className="bg-background block w-full rounded-md border p-2"
            onChange={(e) => setChosen(chosen.map((old, at) => (at === i ? e.target.value : old)))}
          >
            {models.map((model) => <option key={model}>{model}</option>)}
          </select>
        ))}
        {error && <p role="alert" className="text-destructive">{tr(error)}</p>}
        <Button type="button" size="sm" variant="outline" disabled={busy || !draft.trim()} onClick={() => void start()}>
          {busy ? <T k={"Starting…"} /> : <T k={"Run on both"} />}
        </Button>
      </div>
    </details>
  );
}

/** Above a compared task's chat. */
export function CompareBar({ projectId, task, tasks, onSelect, onKept }: {
  projectId: string; task: Task; tasks: Task[]; onSelect: (id: string) => void; onKept: () => void;
}) {
  const tr = useT();
  const [error, setError] = useState("");
  const others = tasks.filter((t) => t.compareId === task.compareId && t.id !== task.id);
  if (!task.compareId || !others.length) return null;

  async function keep() {
    if (!window.confirm(tr("Keep this result? The other task is deleted, with its files."))) return;
    setError("");
    const response = await fetch(`/api/projects/${projectId}/compare`, {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ keep: task.id }),
    }).catch(() => null);
    if (!response?.ok) return setError(await problem(response, tr("Could not delete the other task")));
    onKept();
  }

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-sm">
      <span className="mr-auto break-all"><T k="Comparing. This one runs on {model}." v={{ model: task.model }} /></span>
      {others.map((other) => (
        <Button key={other.id} type="button" size="sm" variant="ghost" onClick={() => onSelect(other.id)}>
          <T k="See {model}" v={{ model: other.model }} />
        </Button>
      ))}
      <Button type="button" size="sm" variant="outline" onClick={() => void keep()}><T k="Keep this result" /></Button>
      {error && <p role="alert" className="text-destructive w-full">{tr(error)}</p>}
    </div>
  );
}
