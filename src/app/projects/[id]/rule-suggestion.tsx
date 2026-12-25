"use client";

import { useEffect, useState } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";

export const CORRECTION_EVENT = "plenum:correction";
/** The rule is drafted in the background, so it is asked for a few times after a correction. */
const DELAYS = [3_000, 10_000, 30_000];

export function RuleSuggestion({ projectId }: { projectId: string }) {
  const tr = useT();
  const url = `/api/projects/${projectId}/rules`;
  const [rule, setRule] = useState<{ id: string; text: string } | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let timers: ReturnType<typeof setTimeout>[] = [];
    let shown = "";
    const load = async () => {
      const response = await fetch(url).catch(() => null);
      // Anyone but the owner gets 404 and never sees a suggestion.
      if (!response?.ok) return;
      const found = (await response.json()).rule as { id: string; text: string } | null;
      setRule(found);
      if (found && found.id !== shown) {
        shown = found.id;
        setText(found.text);
      }
    };
    const corrected = () => {
      timers.forEach(clearTimeout);
      timers = DELAYS.map((delay) => setTimeout(load, delay));
    };
    void load();
    window.addEventListener(CORRECTION_EVENT, corrected);
    return () => {
      window.removeEventListener(CORRECTION_EVENT, corrected);
      timers.forEach(clearTimeout);
    };
  }, [url]);

  async function answer(accept: boolean) {
    setError("");
    const response = await fetch(url, { method: "POST", body: JSON.stringify({ id: rule!.id, accept, text }) });
    if (response.ok) setRule(null);
    else setError((await response.text()) || tr("Could not save"));
  }

  if (!rule) return null;
  return (
    <div className="bg-card space-y-2 rounded-xl border p-3 text-sm">
      <label className="block font-medium">
        <T k="Add a project rule from your correction?" />
        <textarea
          value={text} onChange={(e) => setText(e.target.value)} rows={2} maxLength={300}
          className="bg-background mt-1 w-full rounded-md border p-2 font-normal"
        />
      </label>
      {error && <p role="alert" className="text-destructive">{tr(error)}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={() => void answer(false)}><T k="Dismiss" /></Button>
        <Button type="button" size="sm" disabled={!text.trim()} onClick={() => void answer(true)}><T k="Add rule" /></Button>
      </div>
    </div>
  );
}
