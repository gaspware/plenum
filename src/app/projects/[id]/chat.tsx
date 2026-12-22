"use client";

import { useEffect, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { ASK_AI, FILES_CHANGED } from "@/lib/files/signals";
import type { Message, Partial, StoredEvent } from "@/lib/runs/events";

import { PlanApproval } from "./plan";

type Conversation = { id: string; title: string };

export function Chat({ projectId, initialConversations }: { projectId: string; initialConversations: Conversation[] }) {
  const [conversations, setConversations] = useState(initialConversations);
  // Undefined: a new conversation, created by its first message.
  const [conversationId, setConversationId] = useState<string | undefined>(initialConversations[0]?.id);
  const [events, setEvents] = useState<StoredEvent[]>([]);
  const [partial, setPartial] = useState<Partial>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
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
    source.onmessage = ({ data }) => {
      const message = JSON.parse(data) as Message;
      if ("partial" in message) setPartial(message.partial);
      else {
        const { event } = message;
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

  function show(id?: string) {
    setConversationId(id);
    setEvents([]);
    setPartial(null);
    setPlanMode(undefined);
    setError("");
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    if (await start(draft, planMode ? "plan" : "implement")) setDraft("");
  }

  async function start(message: string, mode: "plan" | "implement") {
    setError("");
    const response = await fetch(`/api/projects/${projectId}/runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message, mode, conversationId }),
    }).catch(() => null);
    if (!response?.ok) {
      setError((await response?.text()) || "Could not start the run.");
      return false;
    }
    const { conversationId: id } = (await response.json()) as { conversationId: string };
    setConversations((all) => (all.some((c) => c.id === id) ? all : [{ id, title: message.slice(0, 80) }, ...all]));
    setConversationId(id);
    return true;
  }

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
      <ol className="flex-1 space-y-3" aria-live="polite">
        {events.map((e) => <Entry key={e.id} event={e} />)}
        {partial && (
          <li>
            <Who agent={partial.agent} model={partial.model} />
            <p className="whitespace-pre-wrap">{partial.text}</p>
          </li>
        )}
      </ol>
      {openPlan && (
        <PlanApproval
          key={openPlan.id}
          content={openPlan.content}
          onApprove={async (content) => {
            if (await start(`Implement this approved plan:\n\n${content}`, "implement")) setPlanMode(false);
          }}
        />
      )}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <form onSubmit={send} className="flex items-end gap-2">
        <textarea
          aria-label="Message" value={draft} onChange={(e) => setDraft(e.target.value)} required rows={3}
          className="grow rounded-md border p-2"
        />
        <label className="flex items-center gap-1 text-sm">
          <input type="checkbox" checked={planMode} onChange={(e) => setPlanMode(e.target.checked)} />
          Plan mode
        </label>
        {running ? (
          <Button
            type="button" variant="outline"
            onClick={() => void fetch(`/api/projects/${projectId}/stop`, { method: "POST" })}
          >
            Stop
          </Button>
        ) : (
          <Button type="submit">Send</Button>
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
