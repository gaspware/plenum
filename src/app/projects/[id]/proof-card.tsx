/** A finished run's proof of work. */
import { CircleCheck, CircleX } from "lucide-react";

import type { StoredEvent } from "@/lib/runs/events";
import { proofCost } from "@/lib/runs/proof-cost";

import { Thumbnail } from "./attachments";

export function ProofCard({ projectId, event }: { projectId: string; event: Extract<StoredEvent, { type: "proof" }> }) {
  const { tests, screenshots } = event;
  return (
    <li className="bg-card space-y-2 rounded-md border p-2 text-sm">
      <p className="font-medium">Proof of work</p>
      {tests ? (
        <details>
          <summary className="cursor-pointer">
            {tests.passed
              ? <CircleCheck aria-hidden className="mr-1 inline size-4 text-green-700 dark:text-green-400" />
              : <CircleX aria-hidden className="text-destructive mr-1 inline size-4" />}
            Tests {tests.passed ? "passed" : "failed"} <span className="text-muted-foreground"><code>{tests.command}</code>, {tests.seconds} s</span>
          </summary>
          <pre className="bg-muted mt-1 max-h-64 overflow-auto rounded-md p-2 text-xs whitespace-pre-wrap">{tests.output || "No output."}</pre>
        </details>
      ) : <p className="text-muted-foreground">No tests were run.</p>}
      {screenshots.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {screenshots.map((s) => (
            <Thumbnail key={s.imageId} name={`Screenshot of ${s.path}`} src={`/api/projects/${projectId}/images/${s.imageId}`} className="h-20 w-28" />
          ))}
        </div>
      )}
      {event.compared?.map((c) => (
        <div key={c.after} className="flex flex-wrap items-center gap-2">
          {(["before", "after"] as const).map((when) => (
            <figure key={when}>
              <Thumbnail name={`${c.path} ${when}`} src={`/api/projects/${projectId}/images/${c[when]}`} className="h-20 w-28" />
              <figcaption className="text-muted-foreground text-xs capitalize">{when}</figcaption>
            </figure>
          ))}
          <code className="text-muted-foreground text-xs break-all">{c.path}{c.screen === "phone" ? " (phone)" : ""}</code>
        </div>
      ))}
      <p className="text-muted-foreground text-xs">{proofCost(event)}</p>
    </li>
  );
}
