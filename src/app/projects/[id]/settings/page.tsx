import { desc, eq } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";

import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { runs } from "@/db/schema";
import { getLimits, usageTotals, type Limits } from "@/lib/agents/budget";
import { PROVIDERS } from "@/lib/agents/models";
import { findOwnProject } from "@/lib/agents/project";
import { getAgentSlots } from "@/lib/agents/slots";
import { getCurrentUser } from "@/lib/auth/current-user";

export const dynamic = "force-dynamic";

const LIMITS: [keyof Limits, string][] = [
  ["runTokens", "Run token budget"],
  ["projectTokens", "Project token budget"],
  ["runUsd", "Run budget, estimated USD (optional)"],
  ["projectUsd", "Project budget, estimated USD (optional)"],
  ["maxSteps", "Model steps per run"],
  ["maxSubagentCalls", "Sub-agent calls per run"],
  ["ciRepairAttempts", "CI repair attempts"],
];

const field = "mt-1 block w-full rounded-md border p-2";

export default async function ProjectSettings({ params }: PageProps<"/projects/[id]/settings">) {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const db = getDb();
  const project = await findOwnProject(db, (await params).id, user.id);
  if (!project) notFound();
  const slots = await getAgentSlots(db, project.id, user.id);
  const limits = await getLimits(db, project.id);
  const [run] = await db.select().from(runs).where(eq(runs.projectId, project.id))
    .orderBy(desc(runs.createdAt)).limit(1);
  const totals = [
    ...(run ? [["Current run", await usageTotals(db, "runId", run.id)] as const] : []),
    ["Project", await usageTotals(db, "projectId", project.id)] as const,
  ];
  return (
    <main className="mx-auto w-full max-w-xl space-y-6 p-6">
      <h1 className="text-2xl font-semibold">{project.repository} settings</h1>
      <ul className="text-sm">
        {totals.map(([label, t]) => (
          <li key={label}>
            {label}: {(t.inputTokens + t.outputTokens).toLocaleString("en-US")} tokens, about ${t.costUsd.toFixed(2)}
            {" "}(estimate)
          </li>
        ))}
      </ul>
      <form method="post" action={`/api/projects/${project.id}/settings`} className="space-y-6">
        <label className="block">
          Test command
          <input
            name="testCommand" defaultValue={project.testCommand ?? ""} maxLength={1000}
            placeholder="Suggested from the repository when empty" className={field}
          />
        </label>
        {slots.map((slot) => (
          <fieldset key={slot.slot} className="grid gap-2 sm:grid-cols-3">
            <legend className="font-semibold capitalize">{slot.slot}</legend>
            <label>Name<input name={`${slot.slot}.name`} defaultValue={slot.name} required className={field} /></label>
            <label>
              Provider
              <select name={`${slot.slot}.provider`} defaultValue={slot.provider} className={field}>
                {PROVIDERS.map((p) => <option key={p}>{p}</option>)}
              </select>
            </label>
            <label>Model<input name={`${slot.slot}.model`} defaultValue={slot.model} required className={field} /></label>
          </fieldset>
        ))}
        <fieldset className="grid gap-2 sm:grid-cols-2">
          <legend className="font-semibold">Budgets and limits</legend>
          {LIMITS.map(([name, label]) => (
            <label key={name}>
              {label}
              <input
                type="number" name={name} min={0} step={name.endsWith("Usd") ? "any" : 1}
                required={!name.endsWith("Usd")} defaultValue={limits[name] ?? ""} className={field}
              />
            </label>
          ))}
        </fieldset>
        <Button type="submit">Save</Button>
      </form>
    </main>
  );
}
