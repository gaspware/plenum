"use client";

import { useState } from "react";

import { Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";
import { RETRIES, type DoneRules } from "@/lib/done/rules";
import { problem } from "@/lib/ui/problem";

export function Done({ projectId, initial }: { projectId: string; initial: DoneRules }) {
  const [tests, setTests] = useState(initial.tests === true);
  const [compare, setCompare] = useState(initial.compare === true);
  const [files, setFiles] = useState((initial.files ?? []).join("\n"));
  const [commands, setCommands] = useState((initial.commands ?? []).join("\n"));
  const [message, setMessage] = useState("");

  async function save() {
    setMessage("");
    const response = await fetch(`/api/projects/${projectId}/done`, {
      method: "PUT", headers: { "content-type": "application/json" },
      body: JSON.stringify({ tests, compare, files: files.split("\n"), commands: commands.split("\n") }),
    }).catch(() => null);
    setMessage(response?.ok ? "Saved." : await problem(response, "Could not save"));
  }

  return (
    <Card id="done" className="scroll-mt-4 space-y-3 text-sm">
      <h2 className="text-base font-semibold">Definition of done</h2>
      <p className="text-muted-foreground">
        Checked when a task changes files. The agents get {RETRIES} more tries, then the task is marked not done.
        Each try uses model tokens.
      </p>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={tests} onChange={(e) => setTests(e.target.checked)} />
        The test command passes, with no test deleted or skipped
      </label>
      <label className="block">
        Files every change must update, one per line
        <textarea className={field} rows={2} value={files} placeholder="CHANGELOG.md" onChange={(e) => setFiles(e.target.value)} />
      </label>
      <label className="block">
        Commands that must succeed, one per line
        <textarea className={field} rows={2} value={commands} placeholder="npm run lint" onChange={(e) => setCommands(e.target.value)} />
      </label>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} />
        Take before and after pictures of the pages the agent looked at (needs the preview command)
      </label>
      <Button onClick={save}>Save</Button>
      {message && <p role="status">{message}</p>}
    </Card>
  );
}
