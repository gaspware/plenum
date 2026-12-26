"use client";

import { msg } from "@/lib/i18n";
import { useEffect, useState } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { repairNotice, type Failure } from "@/lib/ci/notices";

const POLL_MS = 10_000;

const LABELS: Record<Failure["status"], string> = {
  external: "not a Plenum commit",
  pending: "repair waiting",
  repairing: "repairing",
  pushed: msg("fix pushed, waiting for CI"),
  passed: "passed",
  stopped: "repair stopped",
  failed: "repair failed",
  off: msg("automatic repair is off"),
  limit: msg("repair limit reached"),
  skipped: "not repaired",
};

/** Polled, because a webhook can start a repair at any time. */
export function useCi(projectId: string) {
  const [failures, setFailures] = useState<Failure[]>([]);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let before: Failure[] | null = null;
    let closed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      const response = await fetch(`/api/projects/${projectId}/ci`).catch(() => null);
      const after = response?.ok ? ((await response.json().catch(() => null)) as Failure[] | null) : null;
      if (closed) return;
      if (after) {
        const text = repairNotice(before, after);
        if (text) setNotice(text);
        before = after;
        setFailures(after);
      }
      timer = setTimeout(poll, POLL_MS);
    }
    void poll();
    return () => {
      closed = true;
      clearTimeout(timer);
    };
  }, [projectId]);

  return { failures, notice, dismiss: () => setNotice("") };
}

export function CiPanel({ projectId, failures }: { projectId: string; failures: Failure[] }) {
  const tr = useT();
  if (failures.length === 0) return <p className="text-muted-foreground text-sm"><T k="No open CI failures." /></p>;
  return (
    <ul aria-label={tr("CI failures")} className="space-y-2 text-sm">
      {failures.map((f) => (
        <li key={f.id} className="flex flex-wrap items-center gap-2">
          <span>
            <T k="{check} failed on <0>{a1}</0>: {a2}{a3}" v={{ check: f.check, a1: f.sha.slice(0, 7), a2: tr(LABELS[f.status]), a3: f.reason && ` (${f.reason})` }} c={[<code key="0" />]} />
          </span>
          {f.status === "repairing" && (
            <Button
              type="button" size="sm" variant="outline"
              onClick={() => void fetch(`/api/projects/${projectId}/stop`, { method: "POST" })}
            >
              <T k="Stop" />
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Below the chat's run notice, so that neither hides the other. */
export function CiNotice({ text, onDismiss }: { text: string; onDismiss: () => void }) {
  if (!text) return null;
  return (
    <div role="status" className="bg-popover fixed top-14 left-1/2 z-50 w-max max-w-[calc(100%-1.5rem)] -translate-x-1/2 flex items-center gap-3 rounded-md border px-3 py-2 text-sm shadow-lg">
      {text}
      <Button type="button" size="sm" variant="ghost" onClick={onDismiss}><T k="Dismiss" /></Button>
    </div>
  );
}
