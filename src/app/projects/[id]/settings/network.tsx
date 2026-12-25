"use client";

import { useState } from "react";

import { msg } from "@/lib/i18n";
import { T, useT } from "@/lib/i18n/client";
import { Card } from "@/components/page";
import { Button } from "@/components/ui/button";
import { problem } from "@/lib/ui/problem";

type Host = { host: string; status: string };
/** The states a host can be in, for the translations. */
export const HOST_STATES = [msg("pending"), msg("allowed"), msg("denied")];

export function Network({ projectId, ask, initial }: { projectId: string; ask: boolean; initial: Host[] }) {
  const tr = useT();
  const [on, setOn] = useState(ask);
  const [hosts, setHosts] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const url = `/api/projects/${projectId}/network`;

  async function change(next: boolean) {
    setBusy(true);
    setError("");
    const response = await fetch(url, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ask: next }),
    }).catch(() => null);
    if (response?.ok) setOn(next);
    else setError(await problem(response, tr("Could not change the setting")));
    setBusy(false);
  }

  async function forget(host: string) {
    const response = await fetch(`${url}?host=${encodeURIComponent(host)}`, { method: "DELETE" }).catch(() => null);
    if (response?.ok) setHosts((all) => all.filter((h) => h.host !== host));
  }

  return (
    <Card id="network" className="scroll-mt-4 space-y-3 text-sm">
      <h2 className="text-base font-semibold"><T k="Network" /></h2>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-0.5 size-4" checked={on} disabled={busy} onChange={(e) => void change(e.target.checked)} />
        <span><T k="Ask before contacting a new website" /></span>
      </label>
      <p className="text-muted-foreground">
        <T k="Package registries, this repository’s host and a terminal agent’s own service need no approval. Only web traffic (ports 80 and 443) through a proxy works, so SSH and the browser tool cannot reach outside sites. Changing this closes open terminals." />
      </p>
      {error && <p role="alert" className="text-destructive">{tr(error)}</p>}
      {hosts.length > 0 && (
        <ul className="space-y-1">
          {hosts.map(({ host, status }) => (
            <li key={host} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 break-all">{host} <span className="text-muted-foreground">· {tr(status)}</span></span>
              <Button type="button" size="sm" variant="ghost" onClick={() => void forget(host)}><T k="Forget" /></Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
