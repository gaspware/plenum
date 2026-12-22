"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";

import { Button } from "@/components/ui/button";
import { ASK_AI, FILES_CHANGED, OPEN_CONVERSATION } from "@/lib/files/signals";
import type { Message, Partial, StoredEvent } from "@/lib/runs/events";
import { problem } from "@/lib/ui/problem";
import { SHORTCUTS, useShortcut } from "@/lib/ui/shortcuts";

import { PlanApproval } from "./plan";

type Conversation = { id: string; title: string };

const ENDED = { done: "Run finished.", failed: "Run failed.", stopped: "Run stopped." };

/** Shown in an empty conversation; choosing one only fills the message box. */
const EXAMPLES = [
  "Explain how this project is put together.",
  "Run the tests and fix what fails.",
  "Find a bug and suggest a fix.",
];

type Props = {
  projectId: string;
  initialConversations: Conversation[];
  /** From a link to one conversation; the newest otherwise. */
  linked?: string;
  hasModels: boolean;
  /** Where the editor area's Plan tab wants the plan. */
  planTarget: HTMLElement | null;
  onPlanChange: (open: boolean) => void;
  onShowPlan: () => void;
};

export function Chat({ projectId, initialConversations, linked, hasModels, planTarget, onPlanChange, onShowPlan }: Props) {
  const [conversations, setConversations] = useState(initialConversations);
  // Undefined: a new conversation, created by its first message.
  const [conversationId, setConversationId] = useState<string | undefined>(
    initialConversations.find((c) => c.id === linked)?.id ?? initialConversations[0]?.id,
  );
  const [events, setEvents] = useState<StoredEvent[]>([]);
  const [partial, setPartial] = useState<Partial>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [sending, setSending] = useState(false);
  const [offline, setOffline] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  /** False while a stored conversation is being replayed, so old runs raise no notice. */
  const live = useRef(!initialConversations.length);
  const list = useRef<HTMLOListElement>(null);
  /** Follow new messages unless the user has scrolled up. */
  const follow = useRef(true);
  const running = events.findLast((e) => e.type === "status")?.status === "running";
  const [chosenPlanMode, setPlanMode] = useState<boolean>();
  const lastUser = events.findLast((e) => e.type === "user");
  const planMode = chosenPlanMode ?? lastUser?.mode === "plan";
  // A plan can be approved until the next message is sent.
  const plan = events.findLast((e) => e.type === "plan");
  const openPlan = plan && plan.id > (lastUser?.id ?? 0) && !running ? plan : undefined;

  useEffect(() => {
    if (!conversationId) return;
    const source = new EventSource(`/api/projects/${projectId}/events?conversation=${conversationId}`);
    // The browser reconnects by itself.
    source.onerror = () => setOffline(true);
    source.onopen = () => setOffline(false);
    source.onmessage = ({ data }) => {
      const message = JSON.parse(data) as Message;
      if ("partial" in message) {
        // The server sends the streamed text only after the stored events.
        live.current = true;
        setPartial(message.partial);
      } else {
        const { event } = message;
        if (live.current && event.type === "status") setNotice(event.status === "running" ? "" : ENDED[event.status]);
        setEvents((all) => (all.some((e) => e.id === event.id) ? all : [...all, event]));
      }
    };
    return () => source.close();
  }, [projectId, conversationId]);

  // The file browser reloads after anything that may have changed files.
  const changed = events.findLast((e) => e.type === "tool_result" || e.type === "status")?.id;
  useEffect(() => {
    if (changed) window.dispatchEvent(new Event(FILES_CHANGED));
  }, [changed]);

  const hasPlan = Boolean(openPlan);
  useEffect(() => onPlanChange(hasPlan), [hasPlan, onPlanChange]);

  useEffect(() => {
    if (follow.current) list.current?.scrollTo(0, list.current.scrollHeight);
  }, [events, partial]);

  const stop = () => void fetch(`/api/projects/${projectId}/stop`, { method: "POST" });
  useShortcut("stop", () => running && stop());
  useShortcut("planMode", () => setPlanMode(!planMode));

  function show(id?: string) {
    setConversationId(id);
    setEvents([]);
    setPartial(null);
    setPlanMode(undefined);
    setError("");
    setNotice("");
    setOffline(false);
    live.current = !id;
    follow.current = true;
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    if (running || sending || !draft.trim()) return;
    setSending(true);
    if (await start(draft, planMode ? "plan" : "implement")) setDraft("");
    setSending(false);
  }

  async function start(message: string, mode: "plan" | "implement") {
    setError("");
    const response = await fetch(`/api/projects/${projectId}/runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message, mode, conversationId }),
    }).catch(() => null);
    if (!response?.ok) {
      setError(await problem(response, "Could not start the run"));
      return false;
    }
    const { conversationId: id } = (await response.json()) as { conversationId: string };
    setConversations((all) => (all.some((c) => c.id === id) ? all : [{ id, title: message.slice(0, 80) }, ...all]));
    setConversationId(id);
    return true;
  }

  // A task started from an issue or pull request.
  useEffect(() => {
    const open = (event: Event) => {
      const { detail } = event as CustomEvent<Conversation>;
      setConversations((all) => [detail, ...all.filter((c) => c.id !== detail.id)]);
      show(detail.id);
    };
    window.addEventListener(OPEN_CONVERSATION, open);
    return () => window.removeEventListener(OPEN_CONVERSATION, open);
  });

  // Ask AI in the editor. A message that cannot be sent stays in the box.
  useEffect(() => {
    const ask = async (event: Event) => {
      const { detail } = event as CustomEvent<string>;
      if (!(await start(detail, planMode ? "plan" : "implement"))) setDraft(detail);
    };
    window.addEventListener(ASK_AI, ask);
    return () => window.removeEventListener(ASK_AI, ask);
  });

  return (
    <>
      <div className="flex items-center gap-2">
        <select
          aria-label="Conversation" value={conversationId ?? ""} onChange={(e) => show(e.target.value || undefined)}
          className="min-w-0 grow rounded-md border p-2 text-sm"
        >
          <option value="">New conversation</option>
          {conversations.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
        </select>
        {conversationId && (
          <a className="text-sm underline" href={`/api/projects/${projectId}/export?conversation=${conversationId}`}>
            Export
          </a>
        )}
      </div>
      <ol
        ref={list} className="min-h-0 flex-1 space-y-3 overflow-auto" aria-live="polite"
        onScroll={({ currentTarget: el }) => { follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}
      >
        {!conversationId && (
          <li className="space-y-2 text-sm">
            <p className="font-semibold">What should Plenum do?</p>
            <p className="text-muted-foreground">
              Describe a change or ask a question. Turn on Plan mode to approve a plan before any file changes.
            </p>
            {EXAMPLES.map((example) => (
              <Button
                key={example} type="button" variant="outline" size="sm"
                className="h-auto w-full justify-start py-1.5 text-left whitespace-normal"
                onClick={() => { setDraft(example); input.current?.focus(); }}
              >
                {example}
              </Button>
            ))}
          </li>
        )}
        {events.map((e) => <Entry key={e.id} event={e} />)}
        {partial && (
          <li>
            <Who agent={partial.agent} model={partial.model} />
            <p className="whitespace-pre-wrap">{partial.text}</p>
          </li>
        )}
        {running && !partial && <li className="text-muted-foreground animate-pulse text-sm">Working…</li>}
      </ol>
      {offline && <p role="status" className="text-muted-foreground text-sm">Connection lost. Reconnecting…</p>}
      {!hasModels && (
        <p role="alert" className="text-destructive text-sm">
          No models available. <Link className="underline" href="/settings">Add a model key</Link> to run agents.
        </p>
      )}
      {openPlan && (
        <Button type="button" variant="outline" onClick={onShowPlan}>Review plan</Button>
      )}
      {openPlan && planTarget && createPortal(
        <PlanApproval
          key={openPlan.id}
          content={openPlan.content}
          onApprove={async (content) => {
            if (await start(`Implement this approved plan:\n\n${content}`, "implement")) setPlanMode(false);
          }}
        />,
        planTarget,
      )}
      {notice && createPortal(
        <div role="status" className="bg-popover fixed top-3 right-3 z-50 flex items-center gap-3 rounded-md border px-3 py-2 text-sm shadow-lg">
          {notice}
          <Button type="button" size="sm" variant="ghost" onClick={() => setNotice("")}>Dismiss</Button>
        </div>,
        document.body,
      )}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <form onSubmit={send} className="flex flex-wrap items-center justify-end gap-2">
        <textarea
          ref={input} aria-label="Message" value={draft} onChange={(e) => setDraft(e.target.value)} required rows={3}
          placeholder="Message Plenum. Ctrl/⌘+Enter sends."
          onKeyDown={(e) => {
            if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey)) return;
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }}
          className="w-full rounded-md border p-2"
        />
        <label className="mr-auto flex items-center gap-1 text-sm" title={SHORTCUTS.planMode.label}>
          <input type="checkbox" checked={planMode} onChange={(e) => setPlanMode(e.target.checked)} />
          Plan mode
        </label>
        {running ? (
          <Button type="button" variant="outline" title={SHORTCUTS.stop.label} onClick={stop}>
            Stop
          </Button>
        ) : (
          <Button type="submit" disabled={sending}>{sending ? "Sending…" : "Send"}</Button>
        )}
      </form>
    </>
  );
}

const Who = ({ agent, model }: { agent: string; model: string }) => (
  <p className="text-muted-foreground text-xs">{agent} · {model}</p>
);

function Entry({ event }: { event: StoredEvent }) {
  switch (event.type) {
    case "user":
      return <li className="bg-muted rounded-md p-3 whitespace-pre-wrap">{event.text}</li>;
    case "text":
      return (
        <li>
          <Who agent={event.agent} model={event.model} />
          <p className="whitespace-pre-wrap">{event.text}</p>
        </li>
      );
    case "tool":
      return <li className="font-mono text-xs break-all">{event.agent}: {event.tool} {event.input}</li>;
    case "tool_result":
      return (
        <li className="text-xs">
          <details>
            <summary className={event.ok ? "" : "text-destructive"}>{event.ok ? "Result" : "Failed"}</summary>
            <pre className="overflow-x-auto whitespace-pre-wrap">{event.output}</pre>
          </details>
        </li>
      );
    case "notice":
      return <li role="status" className="text-sm italic">{event.text}</li>;
    case "plan":
      return null; // The answer is already listed; PlanApproval offers it for editing.
    case "status":
      return event.status === "stopped" ? <li className="text-sm italic">Stopped.</li> : null;
  }
}
