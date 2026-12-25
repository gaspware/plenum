"use client";

/** The project's plans: the open ones to edit and build, the finished ones as the record. */
import { useCallback, useEffect, useState } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { planSteps, type Plan } from "@/lib/plans/rules";
import { problem } from "@/lib/ui/problem";

const CLOSED: Plan["status"][] = ["done", "dropped"];

export function Plans({ projectId, changed, latest, busy, onBuild }: {
  projectId: string;
  /** Reloads the list when it changes. */
  changed: number;
  /** The plan an agent saved last in this conversation, shown first. */
  latest?: string;
  busy: boolean;
  onBuild: (planId: string) => Promise<boolean>;
}) {
  const tr = useT();
  const [plans, setPlans] = useState<Plan[]>();
  const [chosen, setChosen] = useState<string>();
  /** Unsaved edits, per plan. */
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const base = `/api/projects/${projectId}/plans`;

  const fetchPlans = useCallback(
    () => fetch(base).then((r) => (r.ok ? (r.json() as Promise<Plan[]>) : undefined)).catch(() => undefined),
    [base],
  );
  const load = useCallback(async () => {
    const found = await fetchPlans();
    if (found) setPlans(found);
  }, [fetchPlans]);
  useEffect(() => {
    void fetchPlans().then((found) => found && setPlans(found));
  }, [fetchPlans, changed]);

  if (!plans) return <p className="text-muted-foreground text-sm"><T k="Loading plans…" /></p>;
  if (!plans.length) {
    return <p className="text-muted-foreground text-sm"><T k="No plans yet. Type /plan in the chat to make one." /></p>;
  }
  const plan = plans.find((p) => p.id === (chosen ?? latest)) ?? plans.find((p) => !CLOSED.includes(p.status)) ?? plans[0];
  const content = edits[plan.id] ?? plan.content;
  const dirty = content !== plan.content;
  const locked = plan.status === "building";
  const steps = planSteps(plan.content);

  async function change(body: { content?: string; status?: Plan["status"] }) {
    setError("");
    const response = await fetch(`${base}/${plan.id}`, {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    }).catch(() => null);
    if (!response?.ok) {
      setError(await problem(response, tr("Could not change the plan")));
      return false;
    }
    if (body.content !== undefined) setEdits((all) => ({ ...all, [plan.id]: body.content! }));
    await load();
    return true;
  }

  async function build() {
    if (dirty && !(await change({ content }))) return;
    if (await onBuild(plan.id)) await load();
  }

  const row = (p: Plan) => (
    <li key={p.id}>
      <button
        type="button" aria-current={p.id === plan.id} onClick={() => setChosen(p.id)}
        className={`flex min-h-11 w-full items-center gap-2 rounded-md px-2 py-1 text-left text-sm lg:min-h-8 ${p.id === plan.id ? "bg-muted" : ""}`}
      >
        <span className="truncate">{p.title}</span>
        <span className="text-muted-foreground ml-auto shrink-0 text-xs">
          {p.status}{p.builtAt && ` ${new Date(p.builtAt).toLocaleDateString()}`}
        </span>
      </button>
    </li>
  );
  const finished = plans.filter((p) => CLOSED.includes(p.status));

  return (
    <div className="space-y-2">
      <ul>{plans.filter((p) => !CLOSED.includes(p.status)).map(row)}</ul>
      {finished.length > 0 && (
        <details>
          <summary className="text-muted-foreground cursor-pointer text-sm"><T k="Earlier plans ({length})" v={{ length: finished.length }} /></summary>
          <ul className="max-h-48 overflow-auto">{finished.map(row)}</ul>
        </details>
      )}
      <section className="space-y-2 rounded-md border p-3">
        <h3 className="font-semibold">{plan.title}</h3>
        {steps.length > 0 && plan.status !== "draft" && (
          <ul className="text-sm">
            {steps.map((s) => (
              <li key={s.number}>
                <span aria-label={plan.doneSteps.includes(s.number) ? tr("Done") : tr("Not done")}>
                  {plan.doneSteps.includes(s.number) ? "✓" : "○"}
                </span>{" "}
                {s.number}. {s.text}
              </li>
            ))}
          </ul>
        )}
        <textarea
          aria-label={tr("Plan")} value={content} readOnly={locked} rows={12}
          onChange={(e) => setEdits((all) => ({ ...all, [plan.id]: e.target.value }))}
          className="w-full rounded-md border p-2 font-mono text-sm"
        />
        {error && <p role="alert" className="text-destructive text-sm">{tr(error)}</p>}
        {!locked && (
          <div className="flex flex-wrap gap-2">
            {!CLOSED.includes(plan.status) && (
              <Button type="button" disabled={busy || !content.trim()} onClick={() => void build()}>
                {plan.status === "draft" ? <T k={"Approve and build"} /> : <T k={"Build"} />}
              </Button>
            )}
            {dirty && <Button type="button" variant="outline" onClick={() => void change({ content })}><T k="Save" /></Button>}
            {plan.status === "draft" && (
              <Button type="button" variant="outline" onClick={() => void change({ status: "approved" })}><T k="Approve" /></Button>
            )}
            {!CLOSED.includes(plan.status) && (
              <>
                <Button type="button" variant="ghost" onClick={() => void change({ status: "done" })}><T k="Mark done" /></Button>
                <Button type="button" variant="ghost" onClick={() => void change({ status: "dropped" })}><T k="Drop" /></Button>
              </>
            )}
            {CLOSED.includes(plan.status) && (
              <Button type="button" variant="outline" onClick={() => void change({ status: "draft" })}><T k="Reopen" /></Button>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
