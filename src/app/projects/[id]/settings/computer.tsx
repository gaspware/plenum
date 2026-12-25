"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Card, field } from "@/components/page";
import { problem } from "@/lib/ui/problem";

type Computer = { id: string; name: string; online: boolean };

export function Computer({ projectId, current, computers }: { projectId: string; current: string | null; computers: Computer[] }) {
  const tr = useT();
  const router = useRouter();
  const [value, setValue] = useState(current ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function move(next: string) {
    setBusy(true);
    setError("");
    const response = await fetch(`/api/projects/${projectId}/computer`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ runnerId: next || null }),
    }).catch(() => null);
    if (response?.ok) {
      setValue(next);
      router.refresh();
    } else setError(await problem(response, tr("Could not move the project")));
    setBusy(false);
  }

  return (
    <Card id="computer" className="scroll-mt-4 space-y-3 text-sm">
      <h2 className="text-base font-semibold"><T k="Runs on" /></h2>
      <select aria-label={tr("Runs on")} className={field} value={value} disabled={busy} onChange={(e) => void move(e.target.value)}>
        <option value="">{tr("The Plenum server")}</option>
        {current && !computers.some((c) => c.id === current) && <option value={current}>{tr("A removed computer")}</option>}
        {computers.map((c) => <option key={c.id} value={c.id} disabled={!c.online}>{c.name}{c.online ? "" : <T k={" (offline)"} />}</option>)}
      </select>
      <p className="text-muted-foreground">
        <T k="Each computer keeps its own files. Push your work before switching, or it stays behind until you switch back." />
      </p>
      {busy && <p role="status"><T k="Setting up the project there…" /></p>}
      {error && <p role="alert" className="text-destructive">{tr(error)}</p>}
    </Card>
  );
}
