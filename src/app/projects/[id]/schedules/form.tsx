"use client";

import { useState, type FormEvent } from "react";

import { msg } from "@/lib/i18n";
import { T, useT } from "@/lib/i18n/client";
import { LocalTime } from "@/components/local-time";
import { Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";
import { DAY_NAMES, isTime, nextRun } from "@/lib/schedule/time";
import { MAX_NAME, MAX_PROMPT, TEMPLATES, type ScheduleInput } from "@/lib/schedules/rules";

/** Monday first. */
const WEEK = [1, 2, 3, 4, 5, 6, 0];
const PRESETS = [[msg("Every day"), [0, 1, 2, 3, 4, 5, 6]], [msg("Weekdays"), [1, 2, 3, 4, 5]], [msg("Weekly"), [1]]] as const;
const chip = "min-w-11 rounded-md border px-3 py-1.5 text-sm aria-pressed:bg-primary aria-pressed:text-primary-foreground";

export type Draft = Omit<ScheduleInput, "maxTokens" | "maxUsd"> & { id?: string; maxTokens: string; maxUsd: string };

export function ScheduleForm({ initial, baseBranch, busy, error, onSave, onCancel }: {
  initial: Draft; baseBranch: string; busy: boolean; error: string;
  onSave: (draft: Draft) => void; onCancel: () => void;
}) {
  const tr = useT();
  const [draft, setDraft] = useState(initial);
  const set = (change: Partial<Draft>) => setDraft((d) => ({ ...d, ...change }));
  const zones = Intl.supportedValuesOf("timeZone");
  if (!zones.includes(draft.timeZone)) zones.unshift(draft.timeZone);
  const first = isTime(draft.time) ? nextRun(draft) : null;

  function submit(event: FormEvent) {
    event.preventDefault();
    onSave(draft);
  }

  return (
    <Card aria-labelledby="form-title">
      <form onSubmit={submit} className="space-y-5">
        <h2 id="form-title" className="font-semibold">{draft.id ? <T k={"Edit schedule"} /> : <T k={"New schedule"} />}</h2>
        <label className="block text-sm font-medium">
          <T k="Name" />
          <input
            autoFocus required maxLength={MAX_NAME} value={draft.name} className={`${field} font-normal`}
            placeholder={tr("Update dependencies")} onChange={(e) => set({ name: e.target.value })}
          />
        </label>
        <div className="space-y-2">
          <label className="block text-sm font-medium">
            <T k="What should the agents do?" />
            <textarea
              required rows={5} maxLength={MAX_PROMPT} value={draft.prompt} className={`${field} font-normal`}
              onChange={(e) => set({ prompt: e.target.value })}
            />
          </label>
          {!draft.id && (
            <p className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
              <T k="Start from:" />
              {TEMPLATES.map((t) => (
                <Button key={t.label} type="button" variant="outline" size="sm" onClick={() => set({ name: t.name, prompt: t.prompt, testsOnly: t.testsOnly === true, updatesPackages: t.updatesPackages === true, ...(t.updatesPackages && { openPullRequest: true }) })}>
                  {tr(t.label)}
                </Button>
              ))}
            </p>
          )}
        </div>

        <fieldset className="space-y-3">
          <legend className="text-sm font-medium"><T k="When" /></legend>
          <div className="flex flex-wrap gap-2">
            {PRESETS.map(([label, days]) => (
              <Button key={label} type="button" variant="secondary" size="sm" onClick={() => set({ days: [...days] })}>
                {tr(label)}
              </Button>
            ))}
          </div>
          <div role="group" aria-label={tr("Days")} className="flex flex-wrap gap-1.5">
            {WEEK.map((day) => {
              const on = draft.days.includes(day);
              return (
                <button
                  key={day} type="button" aria-pressed={on} aria-label={DAY_NAMES[day]} className={chip}
                  onClick={() => set({ days: on ? draft.days.filter((d) => d !== day) : [...draft.days, day] })}
                >
                  {DAY_NAMES[day].slice(0, 3)}
                </button>
              );
            })}
          </div>
          <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
            <label className="block text-sm">
              <T k="Time" />
              <input type="time" required value={draft.time} className={field} onChange={(e) => set({ time: e.target.value })} />
            </label>
            <label className="block text-sm">
              <T k="Time zone" />
              <select value={draft.timeZone} className={field} onChange={(e) => set({ timeZone: e.target.value })}>
                {zones.map((zone) => <option key={zone}>{zone}</option>)}
              </select>
            </label>
          </div>
          <p role="status" className="text-muted-foreground text-xs">
            {first ? <><T k="First run <0/>, your time." c={[<LocalTime key="0" iso={first.toISOString()} />]} /></> : <T k={"Pick at least one day and a time."} />}
          </p>
        </fieldset>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium"><T k="Spending limit for each run" /></legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm">
              <T k="Tokens" />
              <input
                type="number" required min={1000} step={1} value={draft.maxTokens} className={field}
                onChange={(e) => set({ maxTokens: e.target.value })}
              />
            </label>
            <label className="block text-sm">
              <T k="Estimated USD (optional)" />
              <input
                type="number" min={0.01} step="any" value={draft.maxUsd} placeholder={tr("No cost limit")} className={field}
                onChange={(e) => set({ maxUsd: e.target.value })}
              />
            </label>
          </div>
          <p className="text-muted-foreground text-xs">
            <T k="The project’s budgets and your monthly cap still apply. A run that reaches a limit stops." />
          </p>
        </fieldset>

        <label className="flex items-center gap-3 text-sm">
          <input
            type="checkbox" className="size-4 shrink-0" checked={draft.testsOnly}
            onChange={(e) => set({ testsOnly: e.target.checked })}
          />
          <T k="Tests only: the run fails if it changes other files or the tests do not pass" />
        </label>

        <label className="flex items-center gap-3 text-sm">
          <input
            type="checkbox" className="size-4 shrink-0" checked={draft.updatesPackages === true}
            onChange={(e) => set({ updatesPackages: e.target.checked })}
          />
          <T k="Package update: nothing is pushed unless the tests still pass" />
        </label>

        <label className="flex gap-3 rounded-md border p-3 text-sm">
          <input
            type="checkbox" className="mt-0.5 size-4 shrink-0" checked={draft.openPullRequest}
            onChange={(e) => set({ openPullRequest: e.target.checked })}
          />
          <span className="space-y-1">
            <span className="block font-medium"><T k="Push a branch and open a pull request without asking me" /></span>
            <span className="text-muted-foreground block text-xs">
              <T k="Plenum commits as you, pushes a new <0>plenum/…</0> branch and opens a pull request into {baseBranch}, showing the name and instructions above. It never pushes to the default branch and never merges. Runs are skipped while its last pull request is open. Unticked, the changes wait in the task for you to review." v={{ baseBranch: baseBranch }} c={[<code key="0" />]} />
            </span>
          </span>
        </label>

        {error && <p role="alert" className="text-destructive text-sm">{tr(error)}</p>}
        <div className="flex gap-2">
          <Button type="submit" disabled={busy || !draft.days.length}>{draft.id ? <T k={"Save changes"} /> : <T k={"Create schedule"} />}</Button>
          <Button type="button" variant="outline" onClick={onCancel}><T k="Cancel" /></Button>
        </div>
      </form>
    </Card>
  );
}
