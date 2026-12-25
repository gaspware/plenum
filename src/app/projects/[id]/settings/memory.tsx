"use client";

import { useState, type FormEvent } from "react";

import { T, useT } from "@/lib/i18n/client";
import { LocalTime } from "@/components/local-time";
import { Button } from "@/components/ui/button";
import { inPrompt, KINDS, MAX_NOTE_CHARS, MAX_PROMPT_CHARS, type Kind, type Note } from "@/lib/memory/rules";
import { problem } from "@/lib/ui/problem";

const field = "rounded-md border bg-background p-2 text-sm";

export function Memory({ projectId, initial }: { projectId: string; initial: Note[] }) {
  const tr = useT();
  const [notes, setNotes] = useState(initial);
  const [draft, setDraft] = useState<{ kind: Kind; text: string }>({ kind: "fact", text: "" });
  const [editing, setEditing] = useState<{ id: string; kind: Kind; text: string } | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const { kept, used } = inPrompt(notes);

  async function send(method: "POST" | "DELETE", body: object, message: string) {
    setBusy(true);
    setError("");
    setDone("");
    const response = await fetch(`/api/projects/${projectId}/memory`, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => null);
    setBusy(false);
    if (!response?.ok) {
      setError(await problem(response, tr("Could not save")));
      return false;
    }
    setNotes(await response.json());
    setDone(message);
    return true;
  }

  const fields = (note: { kind: Kind; text: string }, set: (next: { kind: Kind; text: string }) => void) => (
    <>
      <textarea
        aria-label={tr("Note")} value={note.text} rows={2} maxLength={MAX_NOTE_CHARS}
        onChange={(e) => set({ ...note, text: e.target.value })}
        placeholder={tr("Run tests with npm test -- --run")} className={`${field} block w-full`}
      />
      <div className="flex items-center gap-2">
        <select
          aria-label={tr("Kind of note")} value={note.kind} className={field}
          onChange={(e) => set({ ...note, kind: e.target.value as Kind })}
        >
          {Object.entries(KINDS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <span className="text-muted-foreground mr-auto text-xs">{note.text.length}/{MAX_NOTE_CHARS}</span>
      </div>
    </>
  );

  async function add(event: FormEvent) {
    event.preventDefault();
    if (await send("POST", draft, tr("Saved. The next run will see it."))) setDraft({ ...draft, text: "" });
  }

  return (
    <section id="memory" aria-labelledby="memory-title" className="scroll-mt-4 space-y-3 rounded-lg border p-4">
      <h2 id="memory-title" className="font-semibold"><T k="Memory" /></h2>
      <p className="text-muted-foreground text-sm">
        <T k="Commands, decisions and facts that agents keep, so later runs do not have to work them out again. Check what they save: it can come from files or issues they read. Secrets are removed." />
      </p>
      {notes.length === 0 ? (
        <p className="text-muted-foreground rounded-md border border-dashed p-4 text-center text-sm">
          <T k="Nothing here yet. Agents save notes as they work, and you can add your own." />
        </p>
      ) : (
        <>
          <div className="space-y-1">
            <meter className="h-2 w-full" min={0} max={MAX_PROMPT_CHARS} value={used} aria-label={tr("Prompt space used")} />
            <p className="text-muted-foreground text-xs">
              <T k="{a0} of {a1} characters go to agents with each model call. Your notes come first, then the newest." v={{ a0: used.toLocaleString("en-US"), a1: MAX_PROMPT_CHARS.toLocaleString("en-US") }} />
            </p>
          </div>
          <ul className="divide-y rounded-md border">
            {[...notes].reverse().map((note) => (
              <li key={note.id} className="space-y-2 p-3">
                {editing?.id === note.id ? (
                  <form
                    className="space-y-2"
                    onSubmit={async (event) => {
                      event.preventDefault();
                      if (await send("POST", editing, tr("Saved."))) setEditing(null);
                    }}
                  >
                    {fields(editing, (next) => setEditing({ id: note.id, ...next }))}
                    <div className="flex gap-2">
                      <Button type="submit" size="sm" disabled={busy || !editing.text.trim()}><T k="Save" /></Button>
                      <Button type="button" size="sm" variant="outline" onClick={() => setEditing(null)}><T k="Cancel" /></Button>
                    </div>
                  </form>
                ) : (
                  <>
                    <p className={`text-sm break-words ${kept.has(note) ? "" : "text-muted-foreground"}`}>{note.text}</p>
                    <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                      <span className="bg-muted text-foreground rounded px-1.5">{KINDS[note.kind]}</span>
                      <span>{note.agent ?? <T k={"You"} />} · <LocalTime iso={note.updatedAt} /></span>
                      {!kept.has(note) && <span className="text-destructive"><T k="Not sent: over the limit" /></span>}
                      {deleting === note.id ? (
                        <span className="ml-auto flex items-center gap-2 text-sm">
                          <T k="Delete?" />
                          <Button
                            type="button" size="sm" variant="destructive" disabled={busy}
                            onClick={async () => {
                              if (await send("DELETE", { id: note.id }, tr("Deleted."))) setDeleting(null);
                            }}
                          >
                            <T k="Delete" />
                          </Button>
                          <Button type="button" size="sm" variant="outline" onClick={() => setDeleting(null)}><T k="Keep" /></Button>
                        </span>
                      ) : (
                        <span className="ml-auto flex gap-1">
                          <Button
                            type="button" size="sm" variant="ghost" aria-label={tr("Edit note: {text}", { text: note.text })}
                            onClick={() => { setDeleting(null); setEditing(note); setError(""); setDone(""); }}
                          >
                            <T k="Edit" />
                          </Button>
                          <Button
                            type="button" size="sm" variant="ghost" aria-label={tr("Delete note: {text}", { text: note.text })}
                            onClick={() => setDeleting(note.id)}
                          >
                            <T k="Delete" />
                          </Button>
                        </span>
                      )}
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      <form onSubmit={add} className="space-y-2">
        {fields(draft, setDraft)}
        <Button type="submit" disabled={busy || !draft.text.trim()}><T k="Add note" /></Button>
      </form>
      {error && <p role="alert" className="text-destructive text-sm">{tr(error)}</p>}
      <p role="status" className="text-sm empty:hidden">{done}</p>
    </section>
  );
}
