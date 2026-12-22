import { and, desc, eq, ne } from "drizzle-orm";

import { getDb } from "@/db";
import { ciFailures } from "@/db/schema";

const LABELS: Record<Exclude<typeof ciFailures.$inferSelect.status, "passed">, string> = {
  external: "not a Plenum commit",
  pending: "repair waiting",
  repairing: "repairing",
  pushed: "fix pushed, waiting for CI",
  stopped: "repair stopped",
  failed: "repair failed",
  off: "automatic repair is off",
  limit: "repair limit reached",
  skipped: "not repaired",
};

/** The latest CI failures on the working branch that no later check has closed. */
export async function CiFailures({ projectId }: { projectId: string }) {
  const failures = await getDb().select().from(ciFailures)
    .where(and(eq(ciFailures.projectId, projectId), ne(ciFailures.status, "passed")))
    .orderBy(desc(ciFailures.createdAt)).limit(5);
  if (failures.length === 0) return null;
  return (
    <ul aria-label="CI failures" className="text-sm">
      {failures.map((f) => (
        <li key={f.id}>
          {f.check} failed on <code>{f.sha.slice(0, 7)}</code>: {LABELS[f.status as keyof typeof LABELS]}
          {f.reason && ` (${f.reason})`}
        </li>
      ))}
    </ul>
  );
}
