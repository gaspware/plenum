"use client";

import { useEffect, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { ASK_AI, FILES_CHANGED } from "@/lib/files/signals";
import type { Message, Partial, StoredEvent } from "@/lib/runs/events";

export function Chat({ projectId, initialConversationId }: { projectId: string; initialConversationId?: string }) {
  const [conversationId, setConversationId] = useState(initialConversationId);
  const [events, setEvents] = useState<StoredEvent[]>([]);
  const [partial, setPartial] = useState<Partial>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const running = events.findLast((e) => e.type === "status")?.status === "running";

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

  async function post(message: string) {
    setError("");
    const response = await fetch(`/api/projects/${projectId}/runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message, conversationId }),
    }).catch(() => null);
    if (!response?.ok) {
      setError((await response?.text()) || "Could not start the run.");
      return false;
    }
    setConversationId((await response.json()).conversationId);
    return true;
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    if (await post(draft)) setDraft("");
  }

  // Ask AI in the editor. A message that cannot be sent stays in the box.
  useEffect(() => {
    const ask = async (event: Event) => {
      const { detail } = event as CustomEvent<string>;
      if (!(await post(detail))) setDraft(detail);
    };
    window.addEventListener(ASK_AI, ask);
    return () => window.removeEventListener(ASK_AI, ask);
  });

  return (
    <>
      <ol className="flex-1 space-y-3" aria-live="polite">
        {events.map((e) => <Entry key={e.id} event={e} />)}
        {partial && (
          <li>
            <Who agent={partial.agent} model={partial.model} />
            <p className="whitespace-pre-wrap">{partial.text}</p>
          </li>
        )}
      </ol>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <form onSubmit={send} className="flex items-end gap-2">
        <textarea
          aria-label="Message" value={draft} onChange={(e) => setDraft(e.target.value)} required rows={3}
          className="grow rounded-md border p-2"
        />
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
    case "status":
      return event.status === "stopped" ? <li className="text-sm italic">Stopped.</li> : null;
  }
}
