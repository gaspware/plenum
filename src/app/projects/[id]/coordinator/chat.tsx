"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";
import type { getChat } from "@/lib/coordinator";

import { MessageText } from "../message";

type Chat = Awaited<ReturnType<typeof getChat>>;

export function Coordinator({ projectId, initial }: { projectId: string; initial: Chat }) {
  const tr = useT();
  const api = `/api/projects/${projectId}/coordinator`;
  const [chat, setChat] = useState(initial);
  const [text, setText] = useState("");
  const [sending, setSending] = useState<string | null>(null);
  const [openPullRequest, setOpenPullRequest] = useState(false);
  const [error, setError] = useState("");
  const working = chat.tasks.some((t) => t.status === "pending" || t.status === "running");

  // Only while tasks are under way; it reads the database and calls no model.
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(async () => {
      const response = await fetch(api).catch(() => null);
      if (response?.ok) setChat(await response.json());
    }, 5_000);
    return () => clearInterval(timer);
  }, [api, working]);

  async function send(event: FormEvent) {
    event.preventDefault();
    const content = text.trim();
    if (!content || sending !== null) return;
    setSending(content);
    setText("");
    setError("");
    const response = await fetch(api, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: content, openPullRequest }),
    }).catch(() => null);
    if (response?.ok) setChat(await response.json());
    else {
      setError((response?.status === 400 && await response.text()) || tr("Lost the connection. Reload to see what happened."));
      setText(content);
    }
    setSending(null);
  }

  return (
    <div className="space-y-4">
      {chat.tasks.length > 0 && (
        <Card className="space-y-1 text-sm">
          <h2 className="font-semibold"><T k="Tasks" /></h2>
          <ul className="max-h-48 space-y-1 overflow-auto">
            {chat.tasks.map((task) => (
              <li key={task.id} className="flex gap-2">
                <span className="text-muted-foreground w-20 shrink-0">{task.status === "pending" ? <T k={"queued"} /> : tr(task.status)}</span>
                {task.conversationId
                  ? <Link className="min-w-0 break-words underline" href={`/projects/${projectId}?conversation=${task.conversationId}`}>{task.title}</Link>
                  : <span className="min-w-0 break-words">{task.title}</span>}
              </li>
            ))}
          </ul>
          <Link className="text-muted-foreground underline" href="/board"><T k="Task board" /></Link>
        </Card>
      )}
      {chat.messages.map((message, i) => (
        <div key={i} className={message.role === "user" ? "bg-muted ml-8 rounded-lg p-3 text-sm" : message.role === "report" ? "rounded-lg border p-3 text-sm" : "text-sm"}>
          <span className="sr-only">{message.role === "user" ? <T k={"You"} /> : message.role === "report" ? <T k={"Task report"} /> : <T k={"Coordinator"} />}: </span>
          <MessageText text={message.content} />
        </div>
      ))}
      {sending !== null && <>
        <div className="bg-muted ml-8 rounded-lg p-3 text-sm"><MessageText text={sending} /></div>
        <div className="text-sm"><T k="Thinking…" /></div>
      </>}
      {error && <p role="alert" className="text-destructive text-sm">{tr(error)}</p>}
      <form onSubmit={send} className="space-y-2">
        <label className="block text-sm">
          <T k="Message" />
          <textarea
            value={text} onChange={(e) => setText(e.target.value)} rows={3} className={field}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) e.currentTarget.form?.requestSubmit();
            }}
          />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={openPullRequest} onChange={(e) => setOpenPullRequest(e.target.checked)} />
          <T k="Let new tasks push their branch and open a pull request" />
        </label>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={sending !== null || !text.trim()}><T k="Send" /></Button>
          {chat.messages.length > 0 && (
            <Button
              type="button" variant="ghost" size="sm" disabled={sending !== null}
              onClick={async () => {
                const response = await fetch(api, { method: "DELETE" }).catch(() => null);
                if (response?.ok) setChat(await response.json());
              }}
            >
              <T k="Clear chat" />
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}
