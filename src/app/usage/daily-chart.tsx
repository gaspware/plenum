"use client";

import { DATE_LOCALES, type Locale } from "@/lib/i18n";
import { useState } from "react";

import { T, useLocale, useT } from "@/lib/i18n/client";
import { formatExact, formatTokens, formatUsd } from "@/lib/usage/format";

type Day = { date: string; inputTokens: number; outputTokens: number; costUsd: number; calls: number };
type Metric = "cost" | "tokens";

const dayName = (locale: Locale) => new Intl.DateTimeFormat(DATE_LOCALES[locale], { month: "short", day: "numeric", timeZone: "UTC" });
const label = (date: string, locale: Locale) => dayName(locale).format(new Date(date));

/** The next round number at or above the largest value. */
function ceiling(max: number) {
  const step = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 4, 5, 10].map((n) => n * step).find((n) => n >= max)!;
}

export function DailyChart({ days, initial }: { days: Day[]; initial: Metric }) {
  const tr = useT();
  const locale = useLocale();
  const [metric, setMetric] = useState<Metric>(initial);
  const [active, setActive] = useState<number | null>(null);
  const value = (d: Day) => (metric === "cost" ? d.costUsd : d.inputTokens + d.outputTokens);
  const format = metric === "cost" ? formatUsd : formatTokens;
  const max = Math.max(...days.map(value));
  const top = max > 0 ? ceiling(max) : 1;
  const day = active === null ? null : days[active];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold"><T k="Per day" /></h2>
        <div role="group" aria-label={tr("Chart measure")} className="bg-secondary flex rounded-md p-0.5 text-sm">
          {(["cost", "tokens"] as const).map((m) => (
            <button
              key={m} type="button" aria-pressed={metric === m} onClick={() => setMetric(m)}
              className="text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground rounded px-3 py-1 capitalize aria-pressed:shadow-sm"
            >
              {m}
            </button>
          ))}
        </div>
      </div>
      <p className="text-muted-foreground min-h-10 text-sm sm:min-h-5" aria-live="polite">
        {day ? (
          <>
            <span className="text-foreground font-medium">{label(day.date, locale)}</span>
            {tr(": {a0}, {a1} tokens, {calls} {a3}", { a0: formatUsd(day.costUsd), a1: formatExact(day.inputTokens + day.outputTokens), calls: day.calls, a3: day.calls === 1 ? "call" : "calls" })}
          </>
        ) : <T k={"Point at or tap a day for its figures."} />}
      </p>
      <div className="flex gap-2">
        <div className="text-muted-foreground flex h-40 flex-col justify-between text-right text-xs tabular-nums">
          {[top, top / 2, 0].map((tick) => <span key={tick} className="leading-none">{max > 0 || !tick ? format(tick) : ""}</span>)}
        </div>
        <div className="min-w-0 grow">
          <div className="relative h-40" onPointerLeave={(e) => e.pointerType === "mouse" && setActive(null)}>
            {[0, 50].map((y) => <div key={y} className="absolute inset-x-0 border-t" style={{ top: `${y}%` }} />)}
            <div className="absolute inset-0 flex items-end gap-0.5 border-b">
              {days.map((d, i) => (
                // A plain element: the global touch rule would make a button 44px wide.
                <div
                  key={d.date} tabIndex={0} role="img"
                  aria-label={`${label(d.date, locale)}: ${format(value(d))}`}
                  onPointerEnter={() => setActive(i)} onPointerDown={() => setActive(i)} onFocus={() => setActive(i)}
                  className={`flex h-full min-w-0 flex-1 items-end justify-center ${active === i ? "bg-muted" : ""}`}
                >
                  <div
                    className="bg-chart w-full max-w-6 rounded-t"
                    style={{ height: `${(value(d) / top) * 100}%`, minHeight: value(d) > 0 ? 2 : 0 }}
                  />
                </div>
              ))}
            </div>
          </div>
          <div className="text-muted-foreground mt-1 flex justify-between text-xs">
            {[0, Math.floor(days.length / 2), days.length - 1].map((i) => <span key={i}>{label(days[i].date, locale)}</span>)}
          </div>
        </div>
      </div>
      <details className="text-sm">
        <summary className="text-muted-foreground cursor-pointer"><T k="Show as table" /></summary>
        <div className="mt-2 max-h-64 overflow-auto">
          <table className="w-full text-right tabular-nums">
            <thead className="text-muted-foreground">
              <tr><th className="text-left font-normal"><T k="Day" /></th><th className="font-normal"><T k="Cost" /></th><th className="font-normal"><T k="Tokens" /></th><th className="font-normal"><T k="Calls" /></th></tr>
            </thead>
            <tbody>
              {days.filter((d) => d.calls > 0).map((d) => (
                <tr key={d.date} className="border-t">
                  <td className="py-1 text-left">{label(d.date, locale)}</td>
                  <td>{formatUsd(d.costUsd)}</td>
                  <td>{formatExact(d.inputTokens + d.outputTokens)}</td>
                  <td>{d.calls}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
