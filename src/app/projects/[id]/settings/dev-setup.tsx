"use client";

import { msg } from "@/lib/i18n";
import { useEffect, useState } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import type { DevSetup } from "@/lib/devcontainer/rules";
import { problem } from "@/lib/ui/problem";

const STATES = { running: msg("Running…"), ok: msg("Succeeded"), failed: msg("Failed") };

export function DevEnvironment({ projectId, initial }: { projectId: string; initial: DevSetup | null }) {
  const tr = useT();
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
    if (!response?.ok) return setError(await problem(response, tr("Could not start the setup")));
    setWaiting(true);
  }

  return (
    <section id="environment" className="scroll-mt-4 space-y-3 rounded-lg border p-4">
      <h2 className="font-semibold"><T k="Dev environment" /></h2>
      <p className="text-muted-foreground text-sm">
        <T k="The setup commands and environment in <0>devcontainer.json</0> run in each new checkout, as an ordinary user. Its image, features and anything that needs root are not used." c={[<code key="0" />]} />
      </p>
      <Button type="button" variant="outline" disabled={running} onClick={run}>{running ? <T k={"Running…"} /> : <T k={"Run setup again"} />}</Button>
      {error && <p role="alert" className="text-destructive text-sm">{tr(error)}</p>}
      {setup && (
        <>
          <p role="status" className="text-sm">
            <T k="Last setup: {a0}.{a1}" v={{ a0: tr(STATES[setup.state]), a1: setup.ignored.length > 0 && tr(" Ignored: {a0}.", { a0: setup.ignored.join(", ") }) }} />
          </p>
          {setup.log && <pre className="bg-muted max-h-64 overflow-auto rounded-md p-2 text-xs whitespace-pre-wrap">{setup.log}</pre>}
        </>
      )}
    </section>
  );
}
