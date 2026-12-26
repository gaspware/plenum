"use client";

/** What a run changed, with undo and redo. */
import { useCallback, useEffect, useState } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { FILES_CHANGED } from "@/lib/files/signals";
import type { UndoState } from "@/lib/runs/checkpoints";
import type { StoredEvent } from "@/lib/runs/events";
import { problem } from "@/lib/ui/problem";
import { scoped } from "@/lib/ui/scope";
import { CORRECTION_EVENT } from "./rule-suggestion";

type Changes = Extract<StoredEvent, { type: "changes" }>;
type State = UndoState & { busy?: boolean };

const SHOWN = 5;

/** Which runs can be undone or restored. Reloads whenever files may have changed. */
export function useUndo(projectId: string, scope: string, running: boolean) {
  const [state, setState] = useState<State>();
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    window.addEventListener(FILES_CHANGED, reload);
    window.addEventListener("focus", reload);
    return () => {
      window.removeEventListener(FILES_CHANGED, reload);
      window.removeEventListener("focus", reload);
    };
  }, [reload]);

  useEffect(() => {
    if (running) return;
    let closed = false;
    let retry: ReturnType<typeof setTimeout>;
    void fetch(scoped(`/api/projects/${projectId}/undo`, scope))
      .then(async (response) => {
        if (!response.ok || closed) return;
        const next = (await response.json()) as State;
        // The last event of a run arrives just before the project is free.
        if (next.busy) retry = setTimeout(reload, 1000);
        else setState(next);
      })
      .catch(() => {});
    return () => {
      closed = true;
      clearTimeout(retry);
    };
  }, [projectId, scope, running, version, reload]);

  return { state: running ? undefined : state, reload };
}

const MARK = { added: ["A", "text-green-700 dark:text-green-400"], modified: ["M", ""], deleted: ["D", "text-destructive"] } as const;

function Counts({ added, removed }: { added: number | null; removed: number | null }) {
  if (added === null || removed === null) return <span className="text-muted-foreground"><T k="binary" /></span>;
  return (
    <span className="whitespace-nowrap">
      <span className="text-green-700 dark:text-green-400">+{added}</span>{" "}
      <span className="text-destructive">−{removed}</span>
    </span>
  );
}

type Props = { projectId: string; scope: string; event: Changes; state?: State; reload: () => void; onReview?: () => void };

export function RunChanges({ projectId, scope, event, state, reload, onReview }: Props) {
  const tr = useT();
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** Files edited since, waiting for the user to confirm overwriting them. */
  const [edited, setEdited] = useState<string[]>();
  const { runId, files, total } = event;
  const canUndo = state?.undo === runId;
  const canRedo = state?.redo === runId;
  const undone = state?.undone.includes(runId);
  const waiting = state?.waiting.includes(runId);
  const redo = Boolean(undone);
  const verb = redo ? tr("Redo") : tr("Undo");
  const sum = (key: "added" | "removed") => files.reduce((n, file) => n + (file[key] ?? 0), 0);
  const count = `${total} ${total === 1 ? "file" : "files"}`;

  async function apply(force: boolean) {
    setBusy(true);
    setError("");
    const response = await fetch(scoped(`/api/projects/${projectId}/undo`, scope), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ runId, redo, force }),
    }).catch(() => null);
    const conflict = response?.status === 409 && response.headers.get("content-type")?.includes("json");
    if (conflict) setEdited(((await response.json()) as { edited: string[] }).edited);
    else {
      setEdited(undefined);
      if (response?.ok && !redo) window.dispatchEvent(new Event(CORRECTION_EVENT));
      if (!response?.ok) setError(await problem(response, tr("{verb} failed", { verb: verb })));
      window.dispatchEvent(new Event(FILES_CHANGED));
      reload();
    }
    setBusy(false);
  }

  return (
    <li className="space-y-2 rounded-md border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-medium">{undone ? <T k={"Undone: "} /> : <T k={"Changed "} />}{count}</span>
        {total === files.length && <span className="text-xs"><Counts added={sum("added")} removed={sum("removed")} /></span>}
        <span className="ml-auto flex gap-2">
          {!undone && onReview && <Button type="button" variant="ghost" size="sm" onClick={onReview}><T k="Review" /></Button>}
          {(canUndo || canRedo) && !edited && (
            <Button
              type="button" variant="outline" size="sm" disabled={busy} onClick={() => void apply(false)}
              title={redo ? tr("Bring these changes back") : tr("Put these files back as they were before this run")}
            >
              {busy ? tr("{verb}ing…", { verb: verb }) : verb}
            </Button>
          )}
        </span>
      </div>
      <ul className={`space-y-0.5 font-mono text-xs ${undone ? "opacity-50" : ""}`}>
        {(all ? files : files.slice(0, SHOWN)).map((file) => (
          <li key={file.path} className="flex items-baseline gap-2">
            <span className={MARK[file.status][1]} title={file.status}>{MARK[file.status][0]}</span>
            {/* Right to left, so that a long path loses its start and keeps the file name. */}
            <span dir="rtl" className="min-w-0 grow truncate text-left" title={file.path}><bdi>{file.path}</bdi></span>
            <Counts added={file.added} removed={file.removed} />
          </li>
        ))}
      </ul>
      {files.length > SHOWN && (
        <button type="button" className="text-xs underline" onClick={() => setAll(!all)}>
          {all ? <T k={"Show fewer"} /> : tr("Show {a0} more", { a0: files.length - SHOWN })}
        </button>
      )}
      {all && total > files.length && <p className="text-muted-foreground text-xs"><T k="and {a0} more" v={{ a0: total - files.length }} /></p>}
      {edited && (
        <div
          role="alert" ref={(box) => box?.scrollIntoView({ block: "nearest" })}
          className="bg-muted space-y-2 rounded-md p-2 text-xs"
        >
          <p>
            <T k="Edited since {a0}: <0>{a1}</0>{a2}. {verb} overwrites those edits.{a4}" v={{ a0: redo ? tr("the undo") : tr("this run"), a1: edited.slice(0, 10).join(", "), a2: edited.length > 10 && tr(" and {a0} more", { a0: edited.length - 10 }), verb: verb, a4: !redo && tr(" Redo brings them back.") }} c={[<span key="0" className="font-mono break-all" />]} />
          </p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setEdited(undefined)}><T k="Cancel" /></Button>
            <Button type="button" size="sm" disabled={busy} onClick={() => void apply(true)}><T k="{verb} anyway" v={{ verb: verb }} /></Button>
          </div>
        </div>
      )}
      {waiting && <p className="text-muted-foreground text-xs"><T k="To undo this, undo the newer run first." /></p>}
      {state && !canUndo && !canRedo && !undone && !waiting && (
        <p className="text-muted-foreground text-xs"><T k="Can no longer be undone, for example after a commit or discard." /></p>
      )}
      {error && <p role="alert" className="text-destructive text-xs">{tr(error)}</p>}
    </li>
  );
}
