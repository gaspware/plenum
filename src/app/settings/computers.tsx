"use client";

import { useEffect, useState } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";
import { problem } from "@/lib/ui/problem";

type Computer = { id: string; name: string; online: boolean; problem: string | null; allowMembers: boolean };

export function Computers({ initial, origin, version }: { initial: Computer[]; origin: string; version: string }) {
  const tr = useT();
  const [computers, setComputers] = useState(initial);
  const [name, setName] = useState("");
  const [token, setToken] = useState<string>();
  const [error, setError] = useState<string>();
  const url = "/api/settings/computers";

  // A computer shows up as connected without a reload.
  useEffect(() => {
    const timer = setInterval(async () => {
      const response = await fetch(url).catch(() => null);
      if (response?.ok) setComputers((await response.json()).computers);
    }, 10_000);
    return () => clearInterval(timer);
  }, []);

  async function send(target: string, method: string, body?: object) {
    setError(undefined);
    const response = await fetch(target, {
      method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body),
    }).catch(() => null);
    if (!response?.ok) return void setError(await problem(response, tr("The request failed")));
    const result = await response.json();
    setComputers(result.computers);
    if (result.token) {
      setToken(result.token);
      setName("");
    }
  }

  return (
    <Card id="computers" className="scroll-mt-4 space-y-3">
      <h2 className="font-semibold"><T k="Your computers" /></h2>
      <p className="text-muted-foreground text-sm">
        <T k="Run a project’s sandboxes on your own PC or a second server. It connects out to Plenum and needs only Docker. Choose it in the project’s settings." />
      </p>
      <ul className="space-y-3 text-sm">
        {computers.map((computer) => (
          <li key={computer.id} className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="wrap-anywhere">
                {computer.name}{" "}
                <span className="text-muted-foreground">{computer.problem ?? (computer.online ? <T k={"online"} /> : <T k={"offline"} />)}</span>
              </span>
              <Button type="button" size="sm" variant="outline" onClick={() => void send(`${url}?id=${computer.id}`, "DELETE")}>
                <T k="Remove" />
              </Button>
            </div>
            <label className="text-muted-foreground flex items-start gap-2">
              <input
                type="checkbox" className="mt-0.5 size-4" checked={computer.allowMembers}
                onChange={(e) => void send(url, "PATCH", { id: computer.id, allowMembers: e.target.checked })}
              />
              <span><T k="Members of my shared projects may run tasks and terminals on it" /></span>
            </label>
          </li>
        ))}
      </ul>
      {token && (
        <div role="status" className="space-y-2 rounded-md border p-3 text-sm">
          <p><T k="Run this on the computer. The token is not shown again." /></p>
          <pre className="overflow-x-auto text-xs">{tr("docker run -d --name plenum-runner --restart unless-stopped --user root -v /var/run/docker.sock:/var/run/docker.sock -e PLENUM_URL={origin} -e PLENUM_RUNNER_TOKEN={token} ghcr.io/gaspware/plenum:{version} node runner/runner.mjs", { origin: origin, token: token, version: version })}</pre>
          <p className="text-muted-foreground">
            <T k="To let projects use Docker there, add <0>-e PLENUM_ALLOW_DOCKER=1</0>. A project with Docker on can take control of that computer." c={[<code key="0" />]} />
          </p>
        </div>
      )}
      {error && <p role="alert" className="text-destructive text-sm">{tr(error)}</p>}
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void send(url, "POST", { name });
        }}
      >
        <label className="min-w-48 grow text-sm">
          <T k="Name" />
          <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} className={field} />
        </label>
        <Button type="submit"><T k="Add computer" /></Button>
      </form>
    </Card>
  );
}
