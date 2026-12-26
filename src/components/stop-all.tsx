"use client";

import { OctagonX } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { T, useT } from "@/lib/i18n/client";

async function call(method: "POST" | "DELETE", failed: string) {
  const response = await fetch("/api/stop", { method }).catch(() => null);
  if (!response?.ok) window.alert(failed);
}

/** The emergency stop, in the header. */
export function StopAll({ everyone, labelClass = "sr-only" }: { everyone: boolean; labelClass?: string }) {
  const tr = useT();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function stop() {
    const question = everyone
      ? tr("Stop all agents, test links and schedules on this server, for everyone?")
      : tr("Stop all your agents, test links and schedules?");
    if (!window.confirm(question)) return;
    setBusy(true);
    await call("POST", tr("The emergency stop failed. Try again."));
    setBusy(false);
    router.refresh();
  }
  return (
    <Button variant="ghost" size="sm" className="text-destructive" onClick={stop} disabled={busy} title={tr("Stop everything")}>
      <OctagonX aria-hidden />
      <span className={labelClass}><T k="Stop everything" /></span>
    </Button>
  );
}

/** Shown while a stop is in force. `mine` is false when only the server's owner can lift it. */
export function Stopped({ mine }: { mine: boolean }) {
  const tr = useT();
  const router = useRouter();
  async function lift() {
    await call("DELETE", tr("Could not resume. Try again."));
    router.refresh();
  }
  return (
    <div role="status" className="border-destructive text-destructive flex flex-wrap items-center justify-center gap-3 border-b px-4 py-2 text-sm">
      {mine
        ? <><T k="Everything is stopped. No agents or schedules will run." /><Button size="sm" variant="outline" onClick={lift}><T k="Resume" /></Button></>
        : <T k="The server's owner has stopped everything." />}
    </div>
  );
}
