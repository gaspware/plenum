"use client";

import { useCallback, useEffect, useState } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import type { StoredEvent } from "@/lib/runs/events";
import { KINDS, type Note } from "@/lib/memory/rules";
import { problem } from "@/lib/ui/problem";

/** The notes as they are now, loaded only once a conversation shows one. */
export function useNotes(projectId: string, latest: number | undefined) {
  const [notes, setNotes] = useState<Note[]>();
  const load = useCallback(async () => {
    const response = await fetch(`/api/projects/${projectId}/memory`).catch(() => null);
    if (response?.ok) setNotes(await response.json());
  }, [projectId]);
  useEffect(() => {
    if (!latest) return;
    // Another tab may have changed them.
    const start = setTimeout(load);
    window.addEventListener("focus", load);
    return () => {
      clearTimeout(start);
      window.removeEventListener("focus", load);
    };
  }, [latest, load]);
  return { notes, setNotes };
}

type Props = ReturnType<typeof useNotes> & { projectId: string; event: Extract<StoredEvent, { type: "memory" }> };

/** Tells the user that an agent saved a note, and lets them take it back. */
export function MemoryCard({ projectId, event, notes, setNotes }: Props) {
  const tr = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const note = notes?.find((n) => n.id === event.noteId);
  const changed = note && note.text !== event.text;

  async function takeBack() {
    setBusy(true);
    setError("");
    const { noteId: id, previous } = event;
    const response = await fetch(`/api/projects/${projectId}/memory`, {
      method: previous ? "POST" : "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, ...previous }),
    }).catch(() => null);
    setBusy(false);
    if (!response?.ok) return setError(await problem(response, tr("Could not change the note")));
    setNotes(await response.json());
  }

  return (
    <li className="space-y-1 rounded-md border border-dashed p-3 text-sm">
      <p className="text-muted-foreground text-xs">
        <T k="{agent} {a1} a note · {a2}" v={{ agent: event.agent, a1: event.previous ? tr("updated") : tr("saved"), a2: KINDS[event.kind] }} />
      </p>
      <p className="break-words">{event.text}</p>
      {event.previous && <p className="text-muted-foreground text-xs break-words line-through">{event.previous.text}</p>}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {notes && !note && <span className="text-muted-foreground"><T k="Since deleted." /></span>}
        {changed && <span className="text-muted-foreground"><T k="Since changed to: {text}" v={{ text: note.text }} /></span>}
        <span className="ml-auto" />
        <a className="underline" href={`/projects/${projectId}/settings#memory`}><T k="Manage memory" /></a>
        {note && !changed && (
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={takeBack}>
            {event.previous ? <T k={"Restore previous"} /> : <T k={"Forget"} />}
          </Button>
        )}
      </div>
      {error && <p role="alert" className="text-destructive text-xs">{tr(error)}</p>}
    </li>
  );
}
