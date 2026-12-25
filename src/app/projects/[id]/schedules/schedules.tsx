"use client";

import {
  CircleAlert, CircleCheck, CircleDashed, CircleDot, Clock, GitPullRequest, LoaderCircle, Square,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { LocalTime } from "@/components/local-time";
import { Card } from "@/components/page";
import { Button } from "@/components/ui/button";
import { describe } from "@/lib/schedule/time";
import type { ScheduleView } from "@/lib/schedules";
import { DEFAULT_TOKENS, STATUS_LABELS, TEMPLATES, type RunStatus } from "@/lib/schedules/rules";
import { problem } from "@/lib/ui/problem";

import { ScheduleForm, type Draft } from "./form";

const ICONS: Record<RunStatus, [typeof Clock, string]> = {
  pending: [Clock, "text-muted-foreground"],
  running: [LoaderCircle, "animate-spin motion-reduce:animate-none"],
  opened: [GitPullRequest, "text-chart"],
  changes: [CircleDot, "text-warning"],
  unchanged: [CircleCheck, "text-muted-foreground"],
  skipped: [CircleDashed, "text-muted-foreground"],
  failed: [CircleAlert, "text-destructive"],
  stopped: [Square, "text-muted-foreground"],
};

const blank = (template?: (typeof TEMPLATES)[number]): Draft => ({
  name: template?.name ?? "", prompt: template?.prompt ?? "",
  days: [0, 1, 2, 3, 4, 5, 6], time: "03:00", timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  openPullRequest: false, testsOnly: template?.testsOnly === true, maxTokens: String(DEFAULT_TOKENS), maxUsd: "",
});

const edit = (s: ScheduleView): Draft => ({
  id: s.id, name: s.name, prompt: s.prompt, days: s.days, time: s.time, timeZone: s.timeZone,
  openPullRequest: s.openPullRequest, testsOnly: s.testsOnly, maxTokens: String(s.maxTokens), maxUsd: s.maxUsd === null ? "" : String(s.maxUsd),
});

export function Schedules({ projectId, baseBranch, initial }: {
  projectId: string; baseBranch: string; initial: ScheduleView[];
}) {
  const [schedules, setSchedules] = useState(initial);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const url = `/api/projects/${projectId}/schedules`;
  const active = schedules.some((s) => s.runs.some((r) => r.status === "pending" || r.status === "running"));

  useEffect(() => {
    const timer = setInterval(async () => {
      const response = await fetch(url).catch(() => null);
      if (response?.ok) setSchedules(await response.json());
    }, active ? 4_000 : 30_000);
    return () => clearInterval(timer);
  }, [url, active]);

  function open(next: Draft | null) {
    setDraft(next);
    setDeleting(null);
    setError("");
    setDone("");
  }

  async function send(method: "POST" | "PATCH" | "DELETE", body: object, message: string) {
    setBusy(true);
    setError("");
    setDone("");
    const response = await fetch(url, {
      method, headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    }).catch(() => null);
    setBusy(false);
    if (!response?.ok) {
      setError(await problem(response, "Could not save"));
      return false;
    }
    setSchedules(await response.json());
    setDone(message);
    return true;
  }

  const form = draft && (
    <ScheduleForm
      key={draft.id ?? "new"} initial={draft} baseBranch={baseBranch} busy={busy} error={error}
      onCancel={() => open(null)}
      onSave={async (d) => {
        const body = { ...d, maxTokens: Number(d.maxTokens), maxUsd: d.maxUsd === "" ? null : Number(d.maxUsd) };
        if (await send("POST", body, d.id ? "Schedule saved." : "Schedule created.")) setDraft(null);
      }}
    />
  );

  return (
    <div className="space-y-4">
      <p role="status" className="rounded-md border p-3 text-sm empty:hidden">{done}</p>
      {error && !draft && <p role="alert" className="text-destructive text-sm">{error}</p>}
      {draft && !draft.id ? form : schedules.length > 0 && <Button onClick={() => open(blank())}>New schedule</Button>}
      {!draft && (
        <div className="space-y-1">
          <Button variant="outline" disabled={busy} onClick={() => send("PATCH", { writeTests: true }, "Writing tests.")}>
            Write tests now
          </Button>
          <p className="text-muted-foreground text-xs">
            Adds tests for untested code and opens a pull request. It may change test files only.
          </p>
        </div>
      )}

      {schedules.length === 0 && !draft && (
        <Card className="space-y-3 border-dashed text-center">
          <p className="font-medium">No schedules yet</p>
          <p className="text-muted-foreground text-sm">Have agents do routine work at night, and find it ready in the morning.</p>
          <div className="flex flex-wrap justify-center gap-2">
            {TEMPLATES.map((t) => <Button key={t.label} variant="outline" onClick={() => open(blank(t))}>{t.label}</Button>)}
            <Button onClick={() => open(blank())}>Write your own</Button>
          </div>
        </Card>
      )}

      {schedules.map((s) => {
        if (draft?.id === s.id) return <div key={s.id}>{form}</div>;
        const unfinished = s.runs.some((r) => r.status === "pending" || r.status === "running");
        return (
          <Card key={s.id} aria-label={s.name} className="space-y-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="min-w-0 font-semibold break-words">{s.name}</h2>
                {!s.enabled && <span className="bg-muted rounded px-1.5 text-xs">Paused</span>}
              </div>
              <p className="text-sm">{describe(s)} <span className="text-muted-foreground">({s.timeZone})</span></p>
              <p className="text-muted-foreground text-xs">
                {s.enabled ? <>Next run <LocalTime iso={s.nextRunAt} />, your time</> : "No runs until you resume it"}
                {" · "}{s.openPullRequest ? "Opens a pull request" : "Leaves changes for review"}
                {" · "}up to {s.maxTokens.toLocaleString("en-US")} tokens{s.maxUsd !== null && ` or $${s.maxUsd}`} a run
              </p>
            </div>
            <details className="text-sm">
              <summary className="text-muted-foreground cursor-pointer">Instructions</summary>
              <p className="mt-1 break-words whitespace-pre-wrap">{s.prompt}</p>
            </details>

            {s.runs.length > 0 && (
              <ul aria-label="Recent runs" className="divide-y rounded-md border">
                {s.runs.map((run) => {
                  const [Icon, color] = ICONS[run.status];
                  return (
                    <li key={run.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 p-2 text-sm">
                      <Icon aria-hidden className={`size-4 shrink-0 ${color}`} />
                      <span className="font-medium">{STATUS_LABELS[run.status]}</span>
                      <LocalTime iso={run.at} className="text-muted-foreground text-xs" />
                      <span className="ml-auto flex gap-3">
                        {run.pullRequest && <a className="underline" href={run.pullRequest} target="_blank" rel="noreferrer">Pull request</a>}
                        {run.conversationId && (
                          <Link className="underline" href={`/projects/${projectId}?conversation=${run.conversationId}`}>Open task</Link>
                        )}
                      </span>
                      {run.reason && <p className="text-muted-foreground w-full text-xs">{run.reason}</p>}
                    </li>
                  );
                })}
              </ul>
            )}

            {deleting === s.id ? (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="mr-auto">Delete this schedule? Its tasks and pull requests stay.</span>
                <Button
                  size="sm" variant="destructive" disabled={busy}
                  onClick={() => send("DELETE", { id: s.id }, "Schedule deleted.")}
                >
                  Delete
                </Button>
                <Button size="sm" variant="outline" onClick={() => setDeleting(null)}>Keep</Button>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm" variant="outline" disabled={busy || unfinished}
                  onClick={() => send("PATCH", { id: s.id, run: true }, "Run queued. It starts when a sandbox is free.")}
                >
                  Run now
                </Button>
                <Button
                  size="sm" variant="outline" disabled={busy}
                  onClick={() => send("PATCH", { id: s.id, enabled: !s.enabled }, s.enabled ? "Paused." : "Resumed.")}
                >
                  {s.enabled ? "Pause" : "Resume"}
                </Button>
                <Button size="sm" variant="ghost" className="ml-auto" onClick={() => open(edit(s))}>Edit</Button>
                <Button size="sm" variant="ghost" onClick={() => setDeleting(s.id)}>Delete</Button>
              </div>
            )}
          </Card>
        );
      })}
    </div>
  );
}
