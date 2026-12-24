import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";

import { AppHeader } from "@/components/app-header";
import { Alert, Card, field, Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { getAccountLimits, monthStart } from "@/lib/agents/budget";
import { getCurrentUser } from "@/lib/auth/current-user";
import { scorecard, type Score } from "@/lib/scorecard";
import { addMonths, firstMonth, monthUsage, parseMonth, tokensOf, type Group, type Project } from "@/lib/usage";
import { formatExact, formatTokens, formatUsd } from "@/lib/usage/format";

import { DailyChart } from "./daily-chart";

export const dynamic = "force-dynamic";
export const metadata = { title: "Usage" };

const monthName = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const dayName = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", timeZone: "UTC" });

/** How much of a cap is used. Past 80% the state is also said in words, never by colour alone. */
function Meter({ label, used, cap, format }: { label: string; used: number; cap: number | null; format: (n: number) => string }) {
  const share = cap === null ? 0 : cap === 0 ? 1 : used / cap;
  const state = share >= 1 ? "Cap reached. New model calls are stopped." : share >= 0.8 ? "Close to the cap." : null;
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h3 className="text-muted-foreground text-sm">{label}</h3>
        <p className="text-sm">
          <span className="text-2xl font-semibold">{format(used)}</span>
          <span className="text-muted-foreground">{cap === null ? " · no cap" : ` of ${format(cap)}`}</span>
        </p>
      </div>
      {cap !== null && (
        <div
          role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={cap} aria-valuenow={Math.min(used, cap)}
          aria-valuetext={`${format(used)} of ${format(cap)}`} className="bg-chart/20 h-2 overflow-hidden rounded-full"
        >
          <div
            className={`h-full rounded-full ${share >= 1 ? "bg-destructive" : share >= 0.8 ? "bg-warning" : "bg-chart"}`}
            style={{ width: `${Math.min(share, 1) * 100}%` }}
          />
        </div>
      )}
      {state && <p role="status" className="text-sm font-medium">⚠ {state}</p>}
    </div>
  );
}

function Breakdown({ title, rows, byCost }: { title: string; rows: (Group | Project)[]; byCost: boolean }) {
  const size = (row: Group) => (byCost ? row.costUsd : tokensOf(row));
  const max = Math.max(...rows.map(size));
  return (
    <Card className="space-y-1">
      <h2 className="font-semibold">{title}</h2>
      <ul className="divide-y">
        {rows.map((row) => {
          const allUnpriced = row.unpricedTokens === tokensOf(row);
          return (
            <li key={row.key} className="space-y-1.5 py-3">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <p className="min-w-0 font-medium break-all">
                  {"deleted" in row && !row.deleted
                    ? <Link href={`/projects/${row.key}/settings`} className="hover:underline">{row.label}</Link>
                    : row.label}
                  {"deleted" in row && row.deleted && <span className="text-muted-foreground font-normal"> (deleted)</span>}
                </p>
                <p className="shrink-0 font-medium tabular-nums">
                  {allUnpriced ? <span className="text-muted-foreground font-normal">no price</span> : formatUsd(row.costUsd)}
                </p>
              </div>
              <div aria-hidden className="h-1.5">
                <div className="bg-chart h-full rounded-r" style={{ width: `${max ? (size(row) / max) * 100 : 0}%`, minWidth: size(row) > 0 ? 2 : 0 }} />
              </div>
              <p className="text-muted-foreground text-xs tabular-nums">
                {formatTokens(row.inputTokens)} in · {formatTokens(row.outputTokens)} out · {formatExact(row.calls)} {row.calls === 1 ? "call" : "calls"}
                {!allUnpriced && row.unpricedTokens > 0 && ` · ${formatTokens(row.unpricedTokens)} tokens without a price`}
              </p>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function Scorecard({ scores }: { scores: Score[] }) {
  return (
    <Card className="space-y-2">
      <h2 className="font-semibold">Model scorecard</h2>
      <p className="text-muted-foreground text-sm">
        All time, best value first. Counts runs that changed files or did not finish, under the model that wrote the most.
        A change is kept if its run finished and you did not undo it, discard it or pick another in a comparison.
      </p>
      <ul className="divide-y">
        {scores.map((s) => (
          <li key={s.model} className="space-y-1 py-3">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <p className="min-w-0 font-medium break-all">{s.model}</p>
              <p className="shrink-0 font-medium tabular-nums">
                {s.unpriced ? <span className="text-muted-foreground font-normal">no price</span>
                  : s.kept ? `${formatUsd(s.costUsd / s.kept)} per kept change` : "nothing kept"}
              </p>
            </div>
            <p className="text-muted-foreground text-xs tabular-nums">
              {s.kept} of {s.runs} kept ({Math.round((s.kept / s.runs) * 100)}%)
              {!s.unpriced && ` · ${formatUsd(s.costUsd)} spent`}
              {s.compared > 0 && ` · won ${s.won} of ${s.compared} comparisons`}
              {s.runs < 5 && " · too few runs to judge"}
            </p>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export default async function Usage({ searchParams }: PageProps<"/usage">) {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const db = getDb();
  const { month: wanted, saved, error } = await searchParams;
  const current = monthStart();
  const month = parseMonth(wanted);
  const isCurrent = month.getTime() === current.getTime();
  const [{ total, days, projects, models }, caps, first, scores] = await Promise.all([
    monthUsage(db, user.id, month), getAccountLimits(db, user.id), firstMonth(db, user.id), scorecard(db, user.id),
  ]);
  // Bars compare cost, unless most of the month has no price to compare.
  const byCost = total.unpricedTokens * 2 < tokensOf(total);
  const href = (date: Date) => `/usage?month=${date.toISOString().slice(0, 7)}`;
  const arrows = [
    ["Previous month", ChevronLeft, addMonths(month, -1), month > first],
    ["Next month", ChevronRight, addMonths(month, 1), !isCurrent],
  ] as const;

  return (
    <>
      <AppHeader current="/usage" login={user.login} />
      <Page title="Usage" intro="What your agents have used in all projects. Costs are estimates from list prices; days and months are in UTC.">
        {saved !== undefined && <p role="status" className="rounded-md border p-3 text-sm">Monthly cap saved.</p>}
        {error !== undefined && <Alert>Enter a number of zero or more, or leave the field blank for no cap.</Alert>}

        <nav aria-label="Month" className="flex items-center justify-between gap-2">
          {arrows.map(([name, Icon, target, enabled], i) => (
            <Button key={name} asChild={enabled} variant="outline" size="sm" disabled={!enabled} className={i ? "order-3" : "order-1"}>
              {enabled ? <Link href={href(target)} aria-label={name}><Icon /></Link> : <Icon aria-label={name} />}
            </Button>
          ))}
          <p className="order-2 font-medium">{monthName.format(month)}</p>
        </nav>

        {isCurrent ? (
          <Card className="space-y-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-semibold">Monthly cap</h2>
              <p className="text-muted-foreground text-xs">Resets {dayName.format(addMonths(month, 1))}</p>
            </div>
            <Meter label="Estimated cost" used={total.costUsd} cap={caps.monthlyUsd} format={formatUsd} />
            <Meter label="Tokens" used={tokensOf(total)} cap={caps.monthlyTokens} format={formatTokens} />
            {total.unpricedTokens > 0 && (
              <p className="text-muted-foreground text-sm">
                {formatTokens(total.unpricedTokens)} tokens this month came from models without a price. Only the token cap limits them.
              </p>
            )}
            <details open={error !== undefined}>
              <summary className="cursor-pointer text-sm font-medium">
                {caps.monthlyUsd === null && caps.monthlyTokens === null ? "Set a cap" : "Change cap"}
              </summary>
              <form method="post" action="/api/usage/limits" className="mt-3 grid gap-3 sm:grid-cols-2">
                <label className="text-sm">
                  Estimated USD per month
                  <input type="number" name="monthlyUsd" min={0} step="any" inputMode="decimal" placeholder="No cap" defaultValue={caps.monthlyUsd ?? ""} className={field} />
                </label>
                <label className="text-sm">
                  Tokens per month
                  <input type="number" name="monthlyTokens" min={0} step={1} inputMode="numeric" placeholder="No cap" defaultValue={caps.monthlyTokens ?? ""} className={field} />
                </label>
                <p className="text-muted-foreground text-sm sm:col-span-2">
                  Checked before every model call, in all projects. A run that would pass a cap stops.
                </p>
                <Button type="submit" className="justify-self-start">Save cap</Button>
              </form>
            </details>
          </Card>
        ) : null}

        {total.calls === 0 ? (
          <Card><p className="text-muted-foreground text-sm">No model calls in {monthName.format(month)}.</p></Card>
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {([
                ["Estimated cost", formatUsd(total.costUsd), null],
                ["Input tokens", formatTokens(total.inputTokens), total.inputTokens],
                ["Output tokens", formatTokens(total.outputTokens), total.outputTokens],
                ["Model calls", formatExact(total.calls), null],
              ] as const).map(([name, shown, exact]) => (
                <div key={name} className="bg-card rounded-lg border p-3">
                  <dt className="text-muted-foreground text-xs">{name}</dt>
                  <dd className="text-xl font-semibold" title={exact === null ? undefined : formatExact(exact)}>{shown}</dd>
                </div>
              ))}
            </dl>
            <Card>
              <DailyChart key={month.getTime()} days={days} initial={byCost ? "cost" : "tokens"} />
            </Card>
            <Breakdown title="By project" rows={projects} byCost={byCost} />
            <Breakdown title="By model" rows={models} byCost={byCost} />
          </>
        )}
        {scores.length > 0 && <Scorecard scores={scores} />}
      </Page>
    </>
  );
}
