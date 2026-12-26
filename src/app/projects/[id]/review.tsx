"use client";

import { Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { msg } from "@/lib/i18n";
import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import type { ReviewFinding } from "@/db/schema";
import { ASK_AI } from "@/lib/files/signals";
import { fixMessage } from "@/lib/review/message";
import { anchorKey } from "@/lib/ui/diff";
import { problem } from "@/lib/ui/problem";
import { scoped } from "@/lib/ui/scope";
import { cn } from "@/lib/utils";
import { CORRECTION_EVENT } from "./rule-suggestion";

type Model = { provider: string; model: string };
type Stored = { id: string; diffHash: string; model: string; summary: string; findings: ReviewFinding[]; skipped: string[] };
type State = { review: Stored | null; reviewer: Model; models: Model[] };

const SEVERITY = {
  bug: { label: msg("Bug"), color: "border-l-destructive", badge: "bg-destructive/10 text-destructive" },
  risk: { label: msg("Risk"), color: "border-l-amber-500", badge: "bg-amber-500/15 text-amber-800 dark:text-amber-300" },
  suggestion: { label: msg("Suggestion"), color: "border-l-muted-foreground", badge: "bg-muted text-muted-foreground" },
};

const value = ({ provider, model }: Model) => `${provider}/${model}`;

/** The review of one checkout's changes. `active` is true while its tab is shown. */
export function useReview(projectId: string, scope: string, active: boolean) {
  const tr = useT();
  const [state, setState] = useState<State>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const abort = useRef<AbortController>(null);
  const url = scoped(`/api/projects/${projectId}/review`, scope);

  async function load() {
    const response = await fetch(url).catch(() => null);
    if (response?.ok) setState(await response.json());
    else setError(await problem(response, tr("Could not load the review")));
  }

  useEffect(() => {
    if (!active) return;
    let closed = false;
    void fetch(url).then(async (response) => {
      if (closed || !response.ok) return;
      const next = (await response.json()) as State;
      if (!closed) setState(next);
    }).catch(() => {});
    return () => { closed = true; };
  }, [active, url]);

  async function send(init: RequestInit, fallback: string) {
    setError("");
    const response = await fetch(url, { headers: { "content-type": "application/json" }, ...init }).catch(() => null);
    if (response?.ok) return response;
    if (!init.signal?.aborted) setError(await problem(response, fallback));
    return null;
  }

  async function start() {
    const controller = new AbortController();
    abort.current = controller;
    setBusy(true);
    const response = await send({ method: "POST", signal: controller.signal }, tr("Could not review the changes"));
    const review = response && ((await response.json().catch(() => null)) as Stored | null);
    if (review) setState((s) => s && { ...s, review });
    setBusy(false);
  }

  async function choose(model: Model) {
    if (!(await send({ method: "PUT", body: JSON.stringify(model) }, tr("Could not change the model")))) return;
    setState((s) => s && { ...s, reviewer: model });
  }

  async function mark(ids: number[], status: ReviewFinding["status"]) {
    const review = state?.review;
    if (!review) return;
    setState((s) => s?.review ? {
      ...s, review: { ...s.review, findings: s.review.findings.map((f) => (ids.includes(f.id) ? { ...f, status } : f)) },
    } : s);
    if (!(await send({ method: "PATCH", body: JSON.stringify({ review: review.id, ids, status }) }, tr("Could not save")))) {
      await load();
    } else if (status === "dismissed") window.dispatchEvent(new Event(CORRECTION_EVENT));
  }

  /** Hands the comments to the chat, which starts a run or queues the message behind the current one. */
  function fix(findings: ReviewFinding[]) {
    window.dispatchEvent(new CustomEvent(ASK_AI, { detail: fixMessage(findings) }));
    void mark(findings.map((f) => f.id), "sent");
  }

  return { state, busy, error, start, cancel: () => abort.current?.abort(), choose, mark, fix, reload: load };
}

export type ReviewHandle = ReturnType<typeof useReview>;

export const findingId = (id: number) => `review-finding-${id}`;

export const findingsAt = (findings: ReviewFinding[]) => {
  const map = new Map<string, ReviewFinding[]>();
  for (const f of findings) {
    const key = anchorKey(f.path, f.line);
    map.set(key, [...(map.get(key) ?? []), f]);
  }
  return map;
};

export function Finding({ finding, review, location }: { finding: ReviewFinding; review: ReviewHandle; location?: boolean }) {
  const { label, color, badge } = SEVERITY[finding.severity];
  const dismissed = finding.status === "dismissed";
  return (
    <div
      id={findingId(finding.id)} tabIndex={-1}
      className={cn("bg-background my-1 scroll-mt-2 rounded-md border border-l-4 p-2 font-sans text-sm whitespace-normal", color)}
    >
      <p className="flex flex-wrap items-center gap-2">
        <span className={cn("rounded px-1.5 text-xs font-medium", badge)}>{label}</span>
        <span className={cn("min-w-0 font-medium break-words", dismissed && "text-muted-foreground line-through")}>{finding.title}</span>
      </p>
      {location && (
        <p className="text-muted-foreground font-mono text-xs break-all">{finding.path}{finding.line ? `:${finding.line}` : ""}</p>
      )}
      {!dismissed && <p className="mt-1 break-words whitespace-pre-wrap">{finding.detail}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {dismissed ? (
          <Button type="button" size="sm" variant="ghost" onClick={() => void review.mark([finding.id], "open")}><T k="Restore" /></Button>
        ) : (
          <>
            <Button type="button" size="sm" variant={finding.status === "sent" ? "outline" : "default"} onClick={() => review.fix([finding])}>
              {finding.status === "sent" ? <T k={"Send again"} /> : <T k={"Fix"} />}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => void review.mark([finding.id], "dismissed")}><T k="Dismiss" /></Button>
            {finding.status === "sent" && <span role="status" className="text-muted-foreground text-xs"><T k="Sent to chat" /></span>}
          </>
        )}
      </div>
    </div>
  );
}

/** The button, the model choice and the overview. Comments on lines of the diff are shown there. */
export function ReviewBar({ review, hash, inline, onJump }: {
  review: ReviewHandle;
  /** Of the diff on screen. */
  hash: string;
  /** Ids of the findings that the diff shows next to their line. */
  inline: Set<number>;
  onJump: (id: number) => void;
}) {
  const tr = useT();
  const { state, busy, error } = review;
  const stored = state?.review;
  const open = stored?.findings.filter((f) => f.status === "open") ?? [];
  const stale = stored && stored.diffHash !== hash;
  const current = state ? value(state.reviewer) : "";
  return (
    <section aria-label={tr("AI review")} className="bg-muted/30 space-y-2 rounded-md border p-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant={stored && !stale ? "outline" : "default"} disabled={busy || !state} onClick={() => void review.start()}>
          <Sparkles aria-hidden />
          {busy ? <T k={"Reviewing…"} /> : stored ? <T k={"Review again"} /> : <T k={"Review with AI"} />}
        </Button>
        {busy && <Button type="button" size="sm" variant="ghost" onClick={review.cancel}><T k="Cancel" /></Button>}
        {state && (
          <label className="flex min-w-0 items-center gap-1 text-sm" title={tr("Also the model of the Reviewer agent")}>
            <span className="text-muted-foreground"><T k="with" /></span>
            <select
              aria-label={tr("Review model")} value={current} disabled={busy}
              className="bg-background max-w-64 min-w-0 rounded-md border p-1"
              onChange={(e) => {
                const next = state.models.find((m) => value(m) === e.target.value);
                if (next) void review.choose(next);
              }}
            >
              {!state.models.some((m) => value(m) === current) && <option value={current}>{current}</option>}
              {state.models.map((m) => <option key={value(m)} value={value(m)}>{value(m)}</option>)}
            </select>
          </label>
        )}
      </div>
      {error && <p role="alert" className="text-destructive text-sm whitespace-pre-wrap">{tr(error)}</p>}
      {busy && <p role="status" className="text-muted-foreground animate-pulse text-sm"><T k="Reading the changes. This can take a minute." /></p>}
      {!busy && !stored && state && !error && (
        <p className="text-muted-foreground text-sm"><T k="A second model reads the diff and comments on problems before you commit." /></p>
      )}
      {stored && !busy && (
        <>
          {stale && <p role="status" className="text-sm font-medium"><T k="The changes are different now. Review again to check them." /></p>}
          <p className="text-sm break-words">{stored.summary}</p>
          <p className="text-muted-foreground text-xs">
            {stored.findings.length === 0 ? <T k={"No problems found"} /> : tr("{length} of {length1} comments open", { length: open.length, length1: stored.findings.length })}
            {" · "}{stored.model}
          </p>
          {stored.skipped.length > 0 && (
            <p className="text-sm break-all"><T k="Not reviewed, too large: {a0}" v={{ a0: stored.skipped.join(", ") }} /></p>
          )}
          {stored.findings.some((f) => inline.has(f.id)) && (
            <ul className="space-y-0.5 text-sm">
              {stored.findings.filter((f) => inline.has(f.id)).map((f) => (
                <li key={f.id}>
                  <button type="button" onClick={() => onJump(f.id)} className="w-full truncate text-left underline-offset-2 hover:underline">
                    <span className={cn("mr-1 rounded px-1 text-xs", SEVERITY[f.severity].badge)}>{tr(SEVERITY[f.severity].label)}</span>
                    <span className={cn(f.status !== "open" && "text-muted-foreground", f.status === "dismissed" && "line-through")}>{f.title}</span>
                    <span className="text-muted-foreground font-mono text-xs"> {f.path}:{f.line}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {stored.findings.filter((f) => !inline.has(f.id)).map((f) => <Finding key={f.id} finding={f} review={review} location />)}
          {open.length > 1 && (
            <Button type="button" size="sm" onClick={() => review.fix(open)}><T k="Fix all {length}" v={{ length: open.length }} /></Button>
          )}
        </>
      )}
    </section>
  );
}
