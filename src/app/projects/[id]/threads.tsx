"use client";

/** The helpers' threads: one line each in the chat, and the header of an opened one. */
import { ArrowLeft, Square } from "lucide-react";

import { T } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import type { StoredEvent, ThreadStatus } from "@/lib/runs/events";

export type Thread = { id: string; title: string; slot: string; agent?: string; status: ThreadStatus };

const STATES: Record<ThreadStatus, string> = {
  working: "working", needs_you: "needs you", done: "done", failed: "failed", stopped: "stopped",
};

/** Each thread in its latest state, oldest first. One still marked working after its run ended was cut off. */
export function threadsOf(events: StoredEvent[], running: boolean) {
  const found = new Map<string, Thread>();
  for (const e of events) {
    if (e.type !== "thread") continue;
    const status = e.status === "working" && !running ? "stopped" : e.status;
    found.set(e.threadId, { id: e.threadId, title: e.title, slot: e.slot, agent: e.agent, status });
  }
  return found;
}

export const threadOf = (event: StoredEvent) => ("threadId" in event && event.type !== "thread" ? event.threadId : undefined);

const color = (status: ThreadStatus) =>
  status === "failed" ? "text-destructive" : status === "needs_you" ? "text-primary" : "text-muted-foreground";

export function ThreadRow({ thread, onOpen }: { thread: Thread; onOpen: (id: string) => void }) {
  return (
    <button
      type="button" onClick={() => onOpen(thread.id)}
      className="hover:bg-muted flex min-h-11 w-full items-center gap-2 rounded-md border px-3 py-1.5 text-left text-sm lg:min-h-8"
    >
      <span className="shrink-0 font-medium capitalize">{thread.agent ?? thread.slot}</span>
      <span className="truncate">{thread.title}</span>
      <span className={`ml-auto shrink-0 text-xs ${color(thread.status)} ${thread.status === "working" ? "animate-pulse" : ""}`}>
        {STATES[thread.status]}
      </span>
    </button>
  );
}

export function ThreadHeader({ thread, onBack, onStop }: { thread: Thread; onBack: () => void; onStop: () => void }) {
  return (
    <div className="flex items-center gap-2 border-b pb-2 text-sm">
      <Button type="button" size="sm" variant="ghost" onClick={onBack}>
        <ArrowLeft aria-hidden />
        <T k="Chat" />
      </Button>
      <span className="truncate font-medium">{thread.title}</span>
      <span className={`ml-auto shrink-0 text-xs ${color(thread.status)}`}>{STATES[thread.status]}</span>
      {thread.status === "working" && (
        <Button type="button" size="sm" variant="outline" onClick={onStop}>
          <Square aria-hidden className="fill-current" />
          <T k="Stop thread" />
        </Button>
      )}
    </div>
  );
}
