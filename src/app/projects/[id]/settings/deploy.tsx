"use client";

import { useCallback, useEffect, useState } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import type { App, Deployment } from "@/lib/deploy/coolify";
import { problem } from "@/lib/ui/problem";

type State = { apps?: App[]; chosen: App | null; deployments?: Deployment[] };
const RUNNING = ["queued", "in_progress"];

export function Deploy({ projectId, connected }: { projectId: string; connected: boolean }) {
  const tr = useT();
  const [state, setState] = useState<State | null>(null);
  const [log, setLog] = useState<{ of: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const url = `/api/projects/${projectId}/deploy`;

  const request = useCallback(async (address: string, init?: RequestInit) => {
    const response = await fetch(address, init).catch(() => null);
    if (!response?.ok) {
      setError(await problem(response, tr("Could not reach Coolify")));
      return null;
    }
    setError("");
    return response.json();
  }, [tr]);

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
      <h2 className="font-semibold"><T k="Deploy" /></h2>
      {!connected ? (
        <p className="text-muted-foreground text-sm">
          <T k="<0>Connect Coolify</0> to deploy this project from here." c={[<a key="0" className="underline" href="/settings#coolify" />]} />
        </p>
      ) : state?.apps ? (
        <label className="block text-sm">
          <T k="Coolify application" />
          <select
            className="bg-background block w-full rounded-md border p-2" defaultValue="" disabled={busy}
            onChange={(e) => post({ app: e.target.value })}
          >
            <option value="" disabled>{tr("Choose one")}</option>
            {state.apps.map((a) => <option key={a.uuid} value={a.uuid}>{a.name} ({a.repository} {a.branch})</option>)}
          </select>
        </label>
      ) : state?.chosen ? (
        <>
          <p className="text-sm">
            <T k="<0>{name}</0>: {a1}. Deploys branch <1>{branch}</1>." v={{ name: state.chosen.name, a1: state.chosen.status || tr("unknown"), branch: state.chosen.branch }} c={[<strong key="0" />, <code key="1" />]} />{" "}
            {state.chosen.url && <a className="underline" href={state.chosen.url} target="_blank" rel="noreferrer"><T k="Open" /></a>}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={busy || deploying} onClick={() => post()}>
              {deploying ? <T k={"Deploying…"} /> : <T k={"Deploy"} />}
            </Button>
            <Button type="button" variant="outline" onClick={load}><T k="Refresh" /></Button>
            <Button type="button" variant="outline" onClick={() => show("app")}><T k="App log" /></Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => post({ app: null })}><T k="Change app" /></Button>
          </div>
          <ul className="divide-y text-sm">
            {state.deployments?.map((d) => (
              <li key={d.id} className="flex items-center gap-2 py-1">
                <span className="grow">{d.status} <code>{d.commit}</code></span>
                <Button type="button" size="sm" variant="ghost" onClick={() => show(d.id)}><T k="Log" /></Button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        !error && <p className="text-muted-foreground text-sm"><T k="Loading…" /></p>
      )}
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}{" "}
          {state?.chosen === undefined && connected && <button type="button" className="underline" onClick={() => post({ app: null })}><T k="Change app" /></button>}
        </p>
      )}
      {log && <pre className="bg-muted max-h-80 overflow-auto rounded-md p-2 text-xs whitespace-pre-wrap">{log.text || <T k={"No log yet."} />}</pre>}
    </section>
  );
}
