"use client";

import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import type { DevSetup } from "@/lib/devcontainer/rules";
import { problem } from "@/lib/ui/problem";

const STATES = { running: "Running…", ok: "Succeeded", failed: "Failed" };

export function DevEnvironment({ projectId, initial }: { projectId: string; initial: DevSetup | null }) {
  const [setup, setSetup] = useState(initial);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState("");
  const url = `/api/projects/${projectId}/devcontainer`;
  const running = waiting || setup?.state === "running";

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(async () => {
      const response = await fetch(url).catch(() => null);
      if (!response?.ok) return;
      const next = (await response.json()) as DevSetup | null;
      if (next?.at !== initial?.at) setWaiting(false);
      setSetup(next);
    }, 3000);
    // A repository without the file never reports back.
    const give = setTimeout(() => setWaiting(false), 30_000);
    return () => {
      clearInterval(timer);
      clearTimeout(give);
    };
  }, [running, url, initial?.at]);

  async function run() {
    setError("");
    const response = await fetch(url, { method: "POST" }).catch(() => null);
    if (!response?.ok) return setError(await problem(response, "Could not start the setup"));
    setWaiting(true);
  }

  return (
    <section id="environment" className="scroll-mt-4 space-y-3 rounded-lg border p-4">
      <h2 className="font-semibold">Dev environment</h2>
      <p className="text-muted-foreground text-sm">
        The setup commands and environment in <code>devcontainer.json</code> run in each new checkout, as an ordinary
        user. Its image, features and anything that needs root are not used.
      </p>
      <Button type="button" variant="outline" disabled={running} onClick={run}>{running ? "Running…" : "Run setup again"}</Button>
      {error && <p role="alert" className="text-destructive text-sm">{error}</p>}
      {setup && (
        <>
          <p role="status" className="text-sm">
            Last setup: {STATES[setup.state]}.
            {setup.ignored.length > 0 && ` Ignored: ${setup.ignored.join(", ")}.`}
          </p>
          {setup.log && <pre className="bg-muted max-h-64 overflow-auto rounded-md p-2 text-xs whitespace-pre-wrap">{setup.log}</pre>}
        </>
      )}
    </section>
  );
}
