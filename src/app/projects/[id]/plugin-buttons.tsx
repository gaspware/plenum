"use client";

import { useEffect, useState } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { FILES_CHANGED, PREFILL } from "@/lib/files/signals";
import { problem } from "@/lib/ui/problem";

type Shown = { id: string; plugin: string; label: string; prompt?: string };
type Result = { label: string; ok: boolean; output: string };

/** The buttons of the project's plugins, above the chat. */
export function PluginButtons({ projectId, conversationId }: { projectId: string; conversationId?: string }) {
  const tr = useT();
  const [buttons, setButtons] = useState<Shown[]>([]);
  const [running, setRunning] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    void fetch(`/api/projects/${projectId}/plugins/run`)
      .then(async (response) => { if (response.ok) setButtons(await response.json()); })
      .catch(() => {});
  }, [projectId]);

  async function press({ id, label, prompt }: Shown) {
    if (prompt) return window.dispatchEvent(new CustomEvent(PREFILL, { detail: prompt }));
    setRunning(label);
    setResult(null);
    const query = conversationId ? `?conversation=${conversationId}` : "";
    const response = await fetch(`/api/projects/${projectId}/plugins/run${query}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, label }),
    }).catch(() => null);
    setRunning(null);
    setResult(response?.ok ? { label, ...await response.json() } : { label, ok: false, output: await problem(response, tr("The command could not be run")) });
    // The command may have changed files.
    window.dispatchEvent(new Event(FILES_CHANGED));
  }

  if (!buttons.length) return null;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1" role="group" aria-label={tr("Plugin buttons")}>
        {buttons.map((button) => (
          <Button
            key={`${button.id}:${button.label}`} type="button" size="sm" variant="outline"
            title={tr("Plugin {plugin}", { plugin: button.plugin })} disabled={running !== null} onClick={() => press(button)}
          >
            {running === button.label ? <T k={"Running…"} /> : button.label}
          </Button>
        ))}
      </div>
      {result && (
        <div role="status" className="rounded-md border p-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className={result.ok ? "font-medium" : "text-destructive font-medium"}>{result.label}</span>
            <Button type="button" size="sm" variant="ghost" onClick={() => setResult(null)}><T k="Close" /></Button>
          </div>
          <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words">{result.output}</pre>
        </div>
      )}
    </div>
  );
}
