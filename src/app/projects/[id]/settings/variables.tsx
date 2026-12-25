"use client";

import { useRef, useState, type FormEvent } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { problem } from "@/lib/ui/problem";
import type { Variable } from "@/lib/variables";
import { entryError, looksSecret, parseEnv, type Entry } from "@/lib/variables/rules";

const field = "block w-full rounded-md border p-2 font-mono text-sm";
const blank: Entry = { name: "", value: "", secret: true };

export function Variables({ projectId, initial }: { projectId: string; initial: Variable[] }) {
  const tr = useT();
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
      setError(await problem(response, tr("Could not save")));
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
    if (!entries.length) return setError(tr("No NAME=value lines found."));
    const invalid = entries.map(entryError).find(Boolean);
    if (invalid) {
      setDone("");
      return setError(invalid);
    }
    const what = entries.length === 1 ? entries[0].name : `${entries.length} variables`;
    if (await send("POST", { entries }, tr("Saved {what}. The next command will use it.", { what: what }))) reset();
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
      <h2 id="variables-title" className="font-semibold"><T k="Environment variables and secrets" /></h2>
      <p className="text-muted-foreground text-sm">
        <T k="Set for the agent’s commands, tests and the terminal. Changes apply from the next command. Secrets are stored encrypted, never shown here again, and removed from what is sent to models." />
      </p>
      <p className="border-destructive/50 rounded-md border p-3 text-sm">
        <T k="<0>Code in the sandbox can read these and has internet access</0>, including code the agent writes. Use test or limited-scope credentials, never production ones." c={[<strong key="0" />]} />
      </p>

      {variables.length === 0 ? (
        <p className="text-muted-foreground rounded-md border border-dashed p-4 text-center text-sm">
          <T k="Nothing here yet. Add what your app needs to run, such as <0>DATABASE_URL</0>." c={[<code key="0" />]} />
        </p>
      ) : (
        <ul className="divide-y rounded-md border">
          {variables.map((v) => (
            <li key={v.name} className="flex flex-wrap items-center gap-x-3 gap-y-1 p-2">
              <div className="min-w-0 grow basis-32">
                <code className="block truncate text-sm font-medium" title={v.name}>{v.name}</code>
                <div className="text-muted-foreground flex items-center gap-2 text-xs">
                  {v.secret && <span className="bg-muted text-foreground rounded px-1.5"><T k="Secret" /></span>}
                  <span className="truncate font-mono">{v.secret ? "••••••••" : v.value || <T k={"(empty)"} />}</span>
                </div>
              </div>
              {deleting === v.name ? (
                <div className="ml-auto flex items-center gap-2 text-sm">
                  <T k="Delete?" />
                  <Button
                    type="button" size="sm" variant="destructive" disabled={busy}
                    onClick={async () => {
                      if (await send("DELETE", { name: v.name }, tr("Deleted {name}.", { name: v.name }))) {
                        setDeleting(null);
                        if (editing === v.name) reset();
                      }
                    }}
                  >
                    <T k="Delete" />
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => setDeleting(null)}><T k="Keep" /></Button>
                </div>
              ) : (
                <div className="ml-auto flex gap-1">
                  <Button type="button" size="sm" variant="ghost" aria-label={tr("Edit {name}", { name: v.name })} onClick={() => edit(v)}>
                    <T k="Edit" />
                  </Button>
                  <Button
                    type="button" size="sm" variant="ghost" aria-label={tr("Delete {name}", { name: v.name })}
                    onClick={() => setDeleting(v.name)}
                  >
                    <T k="Delete" />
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
              <T k="Paste the contents of a .env file" />
              <textarea
                value={pasted} onChange={(e) => read(e.target.value)} rows={5} spellCheck={false} autoFocus
                placeholder={tr("DATABASE_URL=postgres://…\nAPI_KEY=…")} className={`${field} mt-1`}
              />
            </label>
            {imported.length > 0 && (
              <ul className="divide-y rounded-md border text-sm">
                {imported.map((entry, i) => (
                  <li key={entry.name} className="flex items-center gap-3 p-2">
                    <code className="min-w-0 grow truncate">{entry.name}</code>
                    {variables.some((v) => v.name === entry.name) && (
                      <span className="text-muted-foreground text-xs"><T k="replaces" /></span>
                    )}
                    <label className="flex items-center gap-1">
                      <input
                        type="checkbox" checked={entry.secret}
                        onChange={(e) => setImported(imported.with(i, { ...entry, secret: e.target.checked }))}
                      />
                      <T k="Secret" />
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
                <T k="Name" />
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
                  placeholder={tr("API_KEY")} className={`${field} mt-1 read-only:bg-muted`}
                />
              </label>
              <label className="block text-sm">
                {editing !== null && draft.secret ? <T k={"New value"} /> : <T k={"Value"} />}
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
                <T k="Secret" />
              </label>
              {draft.secret && (
                <label className="flex items-center gap-1">
                  <input type="checkbox" checked={shown} onChange={(e) => setShown(e.target.checked)} />
                  <T k="Show value" />
                </label>
              )}
              {replaces && <span className="text-muted-foreground"><T k="Replaces the current {a0}." v={{ a0: draft.name.trim() }} /></span>}
            </div>
          </>
        )}
        {error && <p role="alert" className="text-destructive text-sm">{tr(error)}</p>}
        <p role="status" className="text-sm empty:hidden">{done}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy || (imported ? !imported.length : !draft.name.trim())}>
            {busy ? <T k={"Saving…"} />
              : imported ? <T k={"Import"} />
              : editing !== null || replaces ? <T k={"Replace"} /> : <T k={"Add"} />}
          </Button>
          {imported || editing !== null ? (
            <Button type="button" variant="outline" onClick={reset}><T k="Cancel" /></Button>
          ) : (
            <Button type="button" variant="outline" onClick={() => { reset(); setDone(""); setImported([]); }}>
              <T k="Import .env" />
            </Button>
          )}
        </div>
      </form>
    </section>
  );
}
