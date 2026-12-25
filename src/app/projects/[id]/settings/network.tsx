"use client";

import { useState } from "react";

import { Card } from "@/components/page";
import { Button } from "@/components/ui/button";
import { problem } from "@/lib/ui/problem";

type Host = { host: string; status: string };

export function Network({ projectId, ask, initial }: { projectId: string; ask: boolean; initial: Host[] }) {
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
    else setError(await problem(response, "Could not change the setting"));
    setBusy(false);
  }

  async function forget(host: string) {
    const response = await fetch(`${url}?host=${encodeURIComponent(host)}`, { method: "DELETE" }).catch(() => null);
    if (response?.ok) setHosts((all) => all.filter((h) => h.host !== host));
  }

  return (
    <Card id="network" className="scroll-mt-4 space-y-3 text-sm">
      <h2 className="text-base font-semibold">Network</h2>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-0.5 size-4" checked={on} disabled={busy} onChange={(e) => void change(e.target.checked)} />
        <span>Ask before contacting a new website</span>
      </label>
      <p className="text-muted-foreground">
        Package registries, this repository&apos;s host and a terminal agent&apos;s own service need no approval. Only web traffic
        (ports 80 and 443) through a proxy works, so SSH and the browser tool cannot reach outside sites. Changing this closes
        open terminals.
      </p>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {hosts.length > 0 && (
        <ul className="space-y-1">
          {hosts.map(({ host, status }) => (
            <li key={host} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 break-all">{host} <span className="text-muted-foreground">· {status}</span></span>
              <Button type="button" size="sm" variant="ghost" onClick={() => void forget(host)}>Forget</Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
