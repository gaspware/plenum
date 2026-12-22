"use client";

import { useRef, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { problem } from "@/lib/ui/problem";
import type { Variable } from "@/lib/variables";
import { entryError, looksSecret, parseEnv, type Entry } from "@/lib/variables/rules";

const field = "block w-full rounded-md border p-2 font-mono text-sm";
const blank: Entry = { name: "", value: "", secret: true };

export function Variables({ projectId, initial }: { projectId: string; initial: Variable[] }) {
  const [variables, setVariables] = useState(initial);
  const [draft, setDraft] = useState<Entry>(blank);
  const [editing, setEditing] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  /** Lines from a `.env` file waiting to be checked; null while adding one at a time. */
  const [imported, setImported] = useState<Entry[] | null>(null);
  const [pasted, setPasted] = useState("");
  const [deleting, setDeleting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const valueRef = useRef<HTMLTextAreaElement>(null);

  async function send(method: "POST" | "DELETE", body: object, message: string) {
    setBusy(true);
    setError("");
    setDone("");
    const response = await fetch(`/api/projects/${projectId}/variables`, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => null);
    setBusy(false);
    if (!response?.ok) {
      setError(await problem(response, "Could not save"));
      return false;
    }
    setVariables(await response.json());
    setDone(message);
    return true;
  }

  function reset() {
    setDraft(blank);
    setEditing(null);
    setShown(false);
    setImported(null);
    setPasted("");
    setError("");
  }

  function read(text: string) {
    setPasted(text);
    // A name that is already saved keeps its kind.
    setImported(parseEnv(text).map((v) => ({
      ...v, secret: variables.find((old) => old.name === v.name)?.secret ?? looksSecret(v),
    })));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const entries = imported ?? [{ ...draft, name: draft.name.trim() }];
    if (!entries.length) return setError("No NAME=value lines found.");
    const invalid = entries.map(entryError).find(Boolean);
    if (invalid) {
      setDone("");
      return setError(invalid);
    }
    const what = entries.length === 1 ? entries[0].name : `${entries.length} variables`;
    if (await send("POST", { entries }, `Saved ${what}. The next command will use it.`)) reset();
  }

  function edit(variable: Variable) {
    reset();
    setDone("");
    setEditing(variable.name);
    setDraft({ name: variable.name, value: variable.value ?? "", secret: variable.secret });
    // After the form has rendered with the name filled in.
    setTimeout(() => valueRef.current?.focus());
  }

  const replaces = !editing && variables.some((v) => v.name === draft.name.trim());

  return (
    <section id="variables" aria-labelledby="variables-title" className="scroll-mt-4 space-y-3 rounded-lg border p-4">
      <h2 id="variables-title" className="font-semibold">Environment variables and secrets</h2>
      <p className="text-muted-foreground text-sm">
        Set for the agent&apos;s commands, tests and the terminal. Changes apply from the next command. Secrets are
        stored encrypted, never shown here again, and removed from what is sent to models.
      </p>
      <p className="border-destructive/50 rounded-md border p-3 text-sm">
        <strong>Code in the sandbox can read these and has internet access</strong>, including code the agent
        writes. Use test or limited-scope credentials, never production ones.
      </p>

      {variables.length === 0 ? (
        <p className="text-muted-foreground rounded-md border border-dashed p-4 text-center text-sm">
          Nothing here yet. Add what your app needs to run, such as <code>DATABASE_URL</code>.
        </p>
      ) : (
        <ul className="divide-y rounded-md border">
          {variables.map((v) => (
            <li key={v.name} className="flex flex-wrap items-center gap-x-3 gap-y-1 p-2">
              <div className="min-w-0 grow basis-32">
                <div className="flex items-center gap-2">
                  <code className="truncate text-sm font-medium" title={v.name}>{v.name}</code>
                  {v.secret && <span className="bg-muted rounded px-1.5 text-xs">Secret</span>}
                </div>
                <div className="text-muted-foreground truncate font-mono text-xs">
                  {v.secret ? "••••••••" : v.value || "(empty)"}
                </div>
              </div>
              {deleting === v.name ? (
                <div className="ml-auto flex items-center gap-2 text-sm">
                  Delete?
                  <Button
                    type="button" size="sm" variant="destructive" disabled={busy}
                    onClick={async () => {
                      if (await send("DELETE", { name: v.name }, `Deleted ${v.name}.`)) {
                        setDeleting(null);
                        if (editing === v.name) reset();
                      }
                    }}
                  >
                    Delete
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => setDeleting(null)}>Keep</Button>
                </div>
              ) : (
                <div className="ml-auto flex gap-1">
                  <Button type="button" size="sm" variant="ghost" aria-label={`Edit ${v.name}`} onClick={() => edit(v)}>
                    Edit
                  </Button>
                  <Button
                    type="button" size="sm" variant="ghost" aria-label={`Delete ${v.name}`}
                    onClick={() => setDeleting(v.name)}
                  >
                    Delete
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={submit} className="space-y-2" noValidate>
        {imported ? (
          <>
            <label className="block text-sm">
              Paste the contents of a .env file
              <textarea
                value={pasted} onChange={(e) => read(e.target.value)} rows={5} spellCheck={false} autoFocus
                placeholder={"DATABASE_URL=postgres://…\nAPI_KEY=…"} className={`${field} mt-1`}
              />
            </label>
            {imported.length > 0 && (
              <ul className="divide-y rounded-md border text-sm">
                {imported.map((entry, i) => (
                  <li key={entry.name} className="flex items-center gap-3 p-2">
                    <code className="min-w-0 grow truncate">{entry.name}</code>
                    {variables.some((v) => v.name === entry.name) && (
                      <span className="text-muted-foreground text-xs">replaces</span>
                    )}
                    <label className="flex items-center gap-1">
                      <input
                        type="checkbox" checked={entry.secret}
                        onChange={(e) => setImported(imported.with(i, { ...entry, secret: e.target.checked }))}
                      />
                      Secret
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <>
            <div className="grid gap-2 sm:grid-cols-[2fr_3fr]">
              <label className="block text-sm">
                Name
                <input
                  value={draft.name} readOnly={editing !== null} autoComplete="off" spellCheck={false}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  onPaste={(e) => {
                    const text = e.clipboardData.getData("text");
                    if (editing === null && /=/.test(text) && parseEnv(text).length) {
                      e.preventDefault();
                      read(text);
                    }
                  }}
                  placeholder="API_KEY" className={`${field} mt-1 read-only:bg-muted`}
                />
              </label>
              <label className="block text-sm">
                {editing !== null && draft.secret ? "New value" : "Value"}
                <textarea
                  ref={valueRef} value={draft.value} rows={1} autoComplete="off" spellCheck={false}
                  onChange={(e) => setDraft({ ...draft, value: e.target.value })}
                  className={`${field} mt-1 ${draft.secret && !shown ? "[-webkit-text-security:disc]" : ""}`}
                />
              </label>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              <label className="flex items-center gap-1">
                <input
                  type="checkbox" checked={draft.secret}
                  onChange={(e) => setDraft({ ...draft, secret: e.target.checked })}
                />
                Secret
              </label>
              {draft.secret && (
                <label className="flex items-center gap-1">
                  <input type="checkbox" checked={shown} onChange={(e) => setShown(e.target.checked)} />
                  Show value
                </label>
              )}
              {replaces && <span className="text-muted-foreground">Replaces the current {draft.name.trim()}.</span>}
            </div>
          </>
        )}
        {error && <p role="alert" className="text-destructive text-sm">{error}</p>}
        <p role="status" className="text-sm empty:hidden">{done}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy || (imported ? !imported.length : !draft.name.trim())}>
            {busy ? "Saving…"
              : imported ? "Import"
              : editing !== null || replaces ? "Replace" : "Add"}
          </Button>
          {imported || editing !== null ? (
            <Button type="button" variant="outline" onClick={reset}>Cancel</Button>
          ) : (
            <Button type="button" variant="outline" onClick={() => { reset(); setDone(""); setImported([]); }}>
              Import .env
            </Button>
          )}
        </div>
      </form>
    </section>
  );
}
