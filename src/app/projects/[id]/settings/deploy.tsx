"use client";

import { useCallback, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import type { App, Deployment } from "@/lib/deploy/coolify";
import { problem } from "@/lib/ui/problem";

type State = { apps?: App[]; chosen: App | null; deployments?: Deployment[] };
const RUNNING = ["queued", "in_progress"];

export function Deploy({ projectId, connected }: { projectId: string; connected: boolean }) {
  const [state, setState] = useState<State | null>(null);
  const [log, setLog] = useState<{ of: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const url = `/api/projects/${projectId}/deploy`;

  const request = useCallback(async (address: string, init?: RequestInit) => {
    const response = await fetch(address, init).catch(() => null);
    if (!response?.ok) {
      setError(await problem(response, "Could not reach Coolify"));
      return null;
    }
    setError("");
    return response.json();
  }, []);

  const load = useCallback(async () => {
    const next = await request(url);
    if (next) setState(next);
  }, [request, url]);

  useEffect(() => {
    if (!connected) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is set after the fetch
    void load();
  }, [connected, load]);

  const deploying = state?.deployments?.some((d) => RUNNING.includes(d.status));
  useEffect(() => {
    if (!deploying) return;
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [deploying, load]);

  async function post(body?: object) {
    setBusy(true);
    const done = await request(url, {
      method: "POST", headers: { "content-type": "application/json" }, body: body && JSON.stringify(body),
    });
    if (done) {
      setLog(null);
      await load();
    }
    setBusy(false);
  }

  async function show(of: string) {
    const found = await request(`${url}?log=${encodeURIComponent(of)}`);
    if (found) setLog({ of, text: found.log });
  }

  return (
    <section id="deploy" className="scroll-mt-4 space-y-3 rounded-lg border p-4">
      <h2 className="font-semibold">Deploy</h2>
      {!connected ? (
        <p className="text-muted-foreground text-sm">
          <a className="underline" href="/settings#coolify">Connect Coolify</a> to deploy this project from here.
        </p>
      ) : state?.apps ? (
        <label className="block text-sm">
          Coolify application
          <select
            className="bg-background block w-full rounded-md border p-2" defaultValue="" disabled={busy}
            onChange={(e) => post({ app: e.target.value })}
          >
            <option value="" disabled>Choose one</option>
            {state.apps.map((a) => <option key={a.uuid} value={a.uuid}>{a.name} ({a.repository} {a.branch})</option>)}
          </select>
        </label>
      ) : state?.chosen ? (
        <>
          <p className="text-sm">
            <strong>{state.chosen.name}</strong>: {state.chosen.status || "unknown"}. Deploys branch{" "}
            <code>{state.chosen.branch}</code>.{" "}
            {state.chosen.url && <a className="underline" href={state.chosen.url} target="_blank" rel="noreferrer">Open</a>}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={busy || deploying} onClick={() => post()}>
              {deploying ? "Deploying…" : "Deploy"}
            </Button>
            <Button type="button" variant="outline" onClick={load}>Refresh</Button>
            <Button type="button" variant="outline" onClick={() => show("app")}>App log</Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => post({ app: null })}>Change app</Button>
          </div>
          <ul className="divide-y text-sm">
            {state.deployments?.map((d) => (
              <li key={d.id} className="flex items-center gap-2 py-1">
                <span className="grow">{d.status} <code>{d.commit}</code></span>
                <Button type="button" size="sm" variant="ghost" onClick={() => show(d.id)}>Log</Button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        !error && <p className="text-muted-foreground text-sm">Loading…</p>
      )}
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}{" "}
          {state?.chosen === undefined && connected && <button type="button" className="underline" onClick={() => post({ app: null })}>Change app</button>}
        </p>
      )}
      {log && <pre className="bg-muted max-h-80 overflow-auto rounded-md p-2 text-xs whitespace-pre-wrap">{log.text || "No log yet."}</pre>}
    </section>
  );
}
