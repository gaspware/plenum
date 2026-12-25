"use client";

import { useState } from "react";

import { Card } from "@/components/page";
import { Button } from "@/components/ui/button";
import type { ProjectKind } from "@/db/schema";
import { problem } from "@/lib/ui/problem";

export function ProjectType({ projectId, kind }: { projectId: string; kind: ProjectKind }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const terminal = kind === "terminal";

  async function change() {
    const question = terminal
      ? "Switch to a Plenum project? Agents need a model key. The terminal agent's conversations do not carry over."
      : "Switch to a terminal project? It runs a terminal agent. Chats and agent settings are hidden until you switch back. Schedules are turned off.";
    if (!window.confirm(question)) return;
    setBusy(true);
    setError("");
    const response = await fetch(`/api/projects/${projectId}/kind`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: terminal ? "plenum" : "terminal" }),
    }).catch(() => null);
    // A full load: the rest of the page and the workspace change with it.
    if (response?.ok) return window.location.reload();
    setError(await problem(response, "Could not switch the project type"));
    setBusy(false);
  }

  return (
    <Card id="type" className="scroll-mt-4 space-y-3 text-sm">
      <h2 className="text-base font-semibold">Project type</h2>
      <p>This is a {terminal ? "terminal" : "Plenum"} project{terminal && " (runs a terminal agent)"}. The repository, files and branches are the same in both.</p>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <Button type="button" variant="outline" disabled={busy} onClick={() => void change()}>
        Switch to {terminal ? "Plenum" : "terminal project"}
      </Button>
    </Card>
  );
}
