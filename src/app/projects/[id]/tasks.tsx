"use client";

import { msg } from "@/lib/i18n";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import type { Task } from "@/lib/tasks";
import { problem } from "@/lib/ui/problem";
import { cn } from "@/lib/utils";

import { ChatSearch } from "./chat-search";

const POLL_MS = 4000;

/** The project's tasks, kept current: several can run at once, also while another one is open. */
export function useTasks(projectId: string, initial: Task[]) {
  const [tasks, setTasks] = useState(initial);
  const reload = useCallback(async () => {
    const response = await fetch(`/api/projects/${projectId}/tasks`).catch(() => null);
    if (response?.ok) setTasks(await response.json());
  }, [projectId]);

  useEffect(() => {
    const timer = setInterval(() => document.hidden || void reload(), POLL_MS);
    return () => clearInterval(timer);
  }, [reload]);

  /** Shows a task that was just started, until the server's list has it. */
  const add = useCallback((id: string, title: string) => {
    setTasks((all) => all.some((t) => t.id === id) ? all
      // As on the server: the first task gets the project's own checkout.
      : [{ id, title, branch: "", shared: all.length === 0, state: "running" }, ...all]);
    void reload();
  }, [reload]);

  return { tasks, reload, add };
}

const STATE = {
  running: { dot: "bg-green-500 animate-pulse", label: "running" },
  waiting: { dot: "bg-amber-500", label: msg("waiting for its turn") },
  failed: { dot: "bg-destructive", label: "failed" },
  idle: { dot: "bg-muted-foreground/40", label: "idle" },
};

type Props = {
  projectId: string;
  tasks: Task[];
  /** Undefined while a new task is being written. */
  selected?: string;
  onSelect: (id?: string) => void;
  onDeleted: () => void;
  onRenamed: () => void;
};

export function TaskBar({ projectId, tasks, selected, onSelect, onDeleted, onRenamed }: Props) {
  const tr = useT();
  const [error, setError] = useState("");
  const current = useRef<HTMLButtonElement>(null);
  const task = tasks.find((t) => t.id === selected);
  const running = tasks.filter((t) => t.state === "running").length;

  useEffect(() => {
    // Braces: newer browsers return a promise here, which React would take for a cleanup.
    current.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selected]);

  async function rename({ id, title }: Task) {
    const next = window.prompt(tr("Rename this task"), title)?.trim();
    if (!next || next === title) return;
    setError("");
    const response = await fetch(`/api/projects/${projectId}/tasks`, {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversation: id, title: next }),
    }).catch(() => null);
    if (!response?.ok) return setError(await problem(response, tr("Could not rename the task")));
    onRenamed();
  }

  async function remove({ id, title, shared }: Task) {
    const lost = shared
      ? tr("Its messages are deleted. Files in the checkout stay.")
      : tr("Its messages and checkout are deleted, with any uncommitted or unpushed work.");
    if (!window.confirm(tr("Delete “{title}”?\n\n{lost}", { title: title, lost: lost }))) return;
    setError("");
    const response = await fetch(`/api/projects/${projectId}/tasks?conversation=${id}`, { method: "DELETE" })
      .catch(() => null);
    if (!response?.ok) return setError(await problem(response, tr("Could not delete the task")));
    onDeleted();
  }

  return (
    <div className="bg-card relative border-b">
      <div className="flex items-center gap-2 px-2 py-1.5">
        <Button type="button" size="sm" variant={selected ? "outline" : "default"} onClick={() => onSelect(undefined)}>
          <Plus aria-hidden />
          {/* Narrow screens keep the room for the tasks. */}
          <span className="sr-only sm:not-sr-only"><T k="New task" /></span>
        </Button>
        <nav aria-label={tr("Tasks")} className="flex min-w-0 flex-1 gap-1 overflow-x-auto">
          {tasks.map((t) => (
            <button
              key={t.id} ref={t.id === selected ? current : undefined} type="button" title={t.title}
              aria-current={t.id === selected || undefined} onClick={() => onSelect(t.id)}
              className={cn(
                "flex max-w-56 shrink-0 items-center gap-2 rounded-md border border-transparent px-2 py-1 text-sm",
                "hover:bg-muted aria-current:border-primary/30 aria-current:bg-primary/10 aria-current:font-medium",
              )}
            >
              <span aria-hidden className={cn("size-2 shrink-0 rounded-full", STATE[t.state].dot)} />
              <span className="truncate">{t.title}</span>
              <span className="sr-only">, {tr(STATE[t.state].label)}</span>
            </button>
          ))}
        </nav>
        <ChatSearch projectId={projectId} onSelect={onSelect} />
        {running > 1 && <span className="text-muted-foreground hidden shrink-0 text-xs sm:block"><T k="{running} running" v={{ running: running }} /></span>}
        {task && (
          <Button type="button" size="sm" variant="ghost" className="max-sm:w-8 max-sm:px-0" aria-label={tr("Rename this task")} title={tr("Rename this task")} onClick={() => void rename(task)}>
            <Pencil aria-hidden />
          </Button>
        )}
        {task && (
          <Button
            type="button" size="sm" variant="ghost" className="max-sm:w-8 max-sm:px-0" aria-label={tr("Delete this task")}
            disabled={task.state === "running"}
            title={task.state === "running" ? tr("Stop the task before deleting it") : tr("Delete this task")}
            onClick={() => void remove(task)}
          >
            <Trash2 aria-hidden />
          </Button>
        )}
      </div>
      {error && <p role="alert" className="text-destructive px-3 pb-1 text-sm">{tr(error)}</p>}
    </div>
  );
}
