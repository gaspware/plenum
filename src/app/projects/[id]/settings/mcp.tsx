"use client";

import { useState, type FormEvent } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { MAX_TOOLS_ON, suggestName, toolTokens, type McpServer } from "@/lib/mcp/rules";
import { problem } from "@/lib/ui/problem";

const field = "mt-1 block w-full rounded-md border bg-background p-2 text-sm";
const count = (n: number) => n.toLocaleString("en-US");

type Auth = "none" | "bearer" | "header";
type Draft = { id?: string; name: string; url: string; auth: Auth; header: string; value: string };
const blank: Draft = { name: "", url: "", auth: "none", header: "X-API-Key", value: "" };

type Send = (method: "POST" | "PATCH" | "DELETE", body: object) => Promise<string | null>;

export function McpServers({ projectId, initial }: { projectId: string; initial: McpServer[] }) {
  const tr = useT();
  const [servers, setServers] = useState(initial);
  const [draft, setDraft] = useState<Draft | null>(null);
  /** The server whose tool list is open. */
  const [open, setOpen] = useState<string | null>(null);

  /** Answers with what went wrong, or null. */
  const send: Send = async (method, body) => {
    const response = await fetch(`/api/projects/${projectId}/mcp`, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => null);
    if (!response?.ok) return problem(response, tr("Could not save"));
    const next: McpServer[] = await response.json();
    // A new server opens on its tools, which all start off.
    const added = next.find((s) => !servers.some((old) => old.id === s.id));
    if (added) setOpen(added.id);
    setServers(next);
    return null;
  };

  const active = servers.filter((s) => s.enabled).flatMap((s) => s.tools).filter((t) => t.on);
  const tokens = active.reduce((sum, t) => sum + toolTokens(t), 0);

  return (
    <section id="mcp" aria-labelledby="mcp-title" className="scroll-mt-4 space-y-3 rounded-lg border p-4">
      <h2 id="mcp-title" className="font-semibold"><T k="MCP servers" /></h2>
      <p className="text-muted-foreground text-sm">
        <T k="Connect the agents to tools such as a database, documentation or an issue tracker. Only remote servers (streamable HTTP or SSE) are supported, not local commands. Changes apply from the next run." />
      </p>
      {active.length > 0 && (
        <p className="bg-muted rounded-md p-3 text-sm">
          <T k="<0>{length} of {MAX_TOOLS_ON} tools on</0>, about {a2} extra tokens on each step of an agent that gets them all. Fewer tools cost less." v={{ length: active.length, MAX_TOOLS_ON: MAX_TOOLS_ON, a2: count(tokens) }} c={[<strong key="0" />]} />
        </p>
      )}

      {servers.length === 0 && !draft && (
        <p className="text-muted-foreground rounded-md border border-dashed p-4 text-center text-sm">
          <T k="No servers yet. Add one with the address from its documentation." />
        </p>
      )}
      <ul className="space-y-2 empty:hidden">
        {servers.map((server) => (
          <li key={server.id} className="rounded-md border">
            {draft?.id === server.id ? (
              <ServerForm draft={draft} setDraft={setDraft} send={send} saved={server} />
            ) : (
              <Server
                server={server} send={send} open={open === server.id}
                toggle={() => setOpen(open === server.id ? null : server.id)}
                edit={() => setDraft({
                  id: server.id, name: server.name, url: server.url, value: "",
                  auth: !server.headerName ? "none" : server.headerName === "Authorization" ? "bearer" : "header",
                  header: server.headerName && server.headerName !== "Authorization" ? server.headerName : "X-API-Key",
                })}
              />
            )}
          </li>
        ))}
      </ul>

      {draft && !draft.id ? (
        <div className="rounded-md border"><ServerForm draft={draft} setDraft={setDraft} send={send} /></div>
      ) : (
        <Button type="button" variant="outline" onClick={() => setDraft(blank)}><T k="Add server" /></Button>
      )}
    </section>
  );
}

function ServerForm({ draft, setDraft, send, saved }: {
  draft: Draft; setDraft: (draft: Draft | null) => void; send: Send; saved?: McpServer;
}) {
  const tr = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const headerName = { none: "", bearer: "Authorization", header: draft.header.trim() }[draft.auth];
  const keeps = saved?.url === draft.url && saved.headerName === headerName;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const { id, url, value } = draft;
    const failed = await send("POST", { id, url, value, headerName, name: draft.name || suggestName(url) });
    setBusy(false);
    if (failed) return setError(failed);
    setDraft(null);
  }

  return (
    <form onSubmit={submit} className="space-y-2 p-3" noValidate>
      <label className="block text-sm">
        <T k="Server address" />
        <input
          type="url" value={draft.url} autoFocus spellCheck={false} autoComplete="off"
          placeholder={tr("https://mcp.example.com/mcp")} className={field}
          onChange={(e) => setDraft({ ...draft, url: e.target.value })}
        />
      </label>
      <label className="block text-sm">
        <T k="Name" />
        <input
          value={draft.name} spellCheck={false} autoComplete="off" maxLength={20}
          placeholder={suggestName(draft.url) || tr("tracker")} className={field}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
        />
      </label>
      <label className="block text-sm">
        <T k="Sign-in" />
        <select
          value={draft.auth} className={field}
          onChange={(e) => setDraft({ ...draft, auth: e.target.value as Auth })}
        >
          <option value="none">{tr("None")}</option>
          <option value="bearer">{tr("Access token")}</option>
          <option value="header">{tr("API key in a custom header")}</option>
        </select>
      </label>
      {draft.auth === "header" && (
        <label className="block text-sm">
          <T k="Header name" />
          <input
            value={draft.header} spellCheck={false} autoComplete="off" className={field}
            onChange={(e) => setDraft({ ...draft, header: e.target.value })}
          />
        </label>
      )}
      {draft.auth !== "none" && (
        <label className="block text-sm">
          {draft.auth === "bearer" ? <T k={"Access token"} /> : <T k={"API key"} />}
          <input
            type="password" value={draft.value} autoComplete="new-password" className={field}
            placeholder={keeps ? tr("Leave empty to keep the saved one") : ""}
            onChange={(e) => setDraft({ ...draft, value: e.target.value })}
          />
          <span className="text-muted-foreground mt-1 block text-xs">
            <T k="Stored encrypted and never shown again. Use a token with only the access the agents need. Signing in through the server’s own login page (OAuth) is not supported." />
          </span>
        </label>
      )}
      {error && <p role="alert" className="text-destructive text-sm break-words">{tr(error)}</p>}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy || !draft.url.trim()}>
          {busy ? <T k={"Connecting…"} /> : saved ? <T k={"Save and reconnect"} /> : <T k={"Connect"} />}
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={() => setDraft(null)}><T k="Cancel" /></Button>
      </div>
    </form>
  );
}

function Server({ server, send, open, toggle, edit }: {
  server: McpServer; send: Send; open: boolean; toggle: () => void; edit: () => void;
}) {
  const tr = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [filter, setFilter] = useState("");
  const on = server.tools.filter((t) => t.on).map((t) => t.name);
  const needle = filter.trim().toLowerCase();
  const matches = server.tools.filter((t) => `${t.name} ${t.description}`.toLowerCase().includes(needle));

  async function change(method: "PATCH" | "DELETE", body: object, message = "") {
    setBusy(true);
    setError("");
    setDone("");
    const failed = await send(method, { id: server.id, ...body });
    setBusy(false);
    if (failed) setError(failed);
    else setDone(message);
  }

  const choose = (names: string[]) => change("PATCH", { on: names }, tr("Saved."));

  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3">
        <div className="min-w-0 grow basis-40">
          <h3 className="truncate text-sm font-medium">{server.name}</h3>
          <p className="text-muted-foreground truncate text-xs" title={server.url}>{server.url}</p>
        </div>
        <label className="flex items-center gap-1 text-sm">
          <input
            type="checkbox" role="switch" checked={server.enabled} disabled={busy}
            aria-label={tr("Use {name}", { name: server.name })}
            onChange={(e) => change("PATCH", { enabled: e.target.checked }, tr("Saved."))}
          />
          {server.enabled ? <T k={"On"} /> : <T k={"Off"} />}
        </label>
        <Button type="button" size="sm" variant="outline" aria-expanded={open} onClick={toggle}>
          {open ? <T k={"Hide tools"} /> : tr("Tools: {length} of {length1} on", { length: on.length, length1: server.tools.length })}
        </Button>
      </div>
      {open && (
        <div className="space-y-2 border-t p-3">
          {server.tools.length === 0 ? (
            <p className="text-muted-foreground text-sm"><T k="This server offers no tools." /></p>
          ) : (
            <>
              <p className="text-muted-foreground text-xs">
                <T k="Tick what the agents need. Builder gets every ticked tool. Scout, Reviewer and plan mode only get those the server marks read-only, so connect servers whose labels you trust." />
              </p>
              {server.tools.length > 6 && (
                <input
                  type="search" value={filter} onChange={(e) => setFilter(e.target.value)}
                  placeholder={tr("Filter tools")} aria-label={tr("Filter {name} tools", { name: server.name })} className={field}
                />
              )}
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button" size="sm" variant="outline" disabled={busy}
                  onClick={() => choose([...new Set([...on, ...matches.filter((t) => t.readOnly).map((t) => t.name)])])}
                >
                  <T k="Tick read-only" />
                </Button>
                <Button
                  type="button" size="sm" variant="outline" disabled={busy || !on.length} onClick={() => choose([])}
                >
                  <T k="Untick all" />
                </Button>
              </div>
              <ul className="max-h-96 divide-y overflow-y-auto rounded-md border">
                {matches.map((t) => (
                  <li key={t.name}>
                    <label className="hover:bg-accent/50 flex cursor-pointer gap-2 p-2">
                      <input
                        type="checkbox" className="mt-1" checked={t.on} disabled={busy}
                        onChange={(e) => choose(e.target.checked ? [...on, t.name] : on.filter((n) => n !== t.name))}
                      />
                      <span className="min-w-0 grow">
                        <span className="flex flex-wrap items-center gap-x-2">
                          <code className="text-sm font-medium break-all">{t.name}</code>
                          <span className="bg-muted rounded px-1.5 text-xs">
                            {t.readOnly ? <T k={"Read-only"} /> : <T k={"Can change data"} />}
                          </span>
                          <span className="text-muted-foreground text-xs"><T k="≈{a0} tokens" v={{ a0: count(toolTokens(t)) }} /></span>
                        </span>
                        <span className="text-muted-foreground line-clamp-2 text-xs" title={t.description}>
                          {t.description}
                        </span>
                      </span>
                    </label>
                  </li>
                ))}
                {!matches.length && <li className="text-muted-foreground p-2 text-sm"><T k="No tool matches." /></li>}
              </ul>
            </>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button" size="sm" variant="ghost" disabled={busy}
              onClick={() => change("PATCH", { refresh: true }, tr("Tool list updated."))}
            >
              <T k="Refresh tools" />
            </Button>
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={edit}><T k="Edit" /></Button>
            {deleting ? (
              <span className="flex items-center gap-2 text-sm">
                <T k="Delete {name}?" v={{ name: server.name }} />
                <Button
                  type="button" size="sm" variant="destructive" disabled={busy}
                  onClick={() => change("DELETE", {})}
                >
                  <T k="Delete" />
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => setDeleting(false)}><T k="Keep" /></Button>
              </span>
            ) : (
              <Button type="button" size="sm" variant="ghost" onClick={() => setDeleting(true)}><T k="Delete" /></Button>
            )}
          </div>
        </div>
      )}
      {error && <p role="alert" className="text-destructive px-3 pb-2 text-sm break-words">{tr(error)}</p>}
      <p role="status" className="text-muted-foreground px-3 pb-2 text-xs empty:hidden">{busy ? <T k={"Working…"} /> : done}</p>
    </div>
  );
}
