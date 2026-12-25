"use client";

import { useState, type FormEvent } from "react";

import { T, useT } from "@/lib/i18n/client";
import { field } from "@/components/page";
import { Button } from "@/components/ui/button";
import type { QuickMessage } from "@/db/schema";

import { MessageText } from "../../projects/[id]/message";

export function Chat({ id, initial }: { id: string; initial: QuickMessage[] }) {
  const tr = useT();
  const [messages, setMessages] = useState(initial);
  const [text, setText] = useState("");
  const [answer, setAnswer] = useState<string | null>(null);
  const [error, setError] = useState("");

  async function send(event: FormEvent) {
    event.preventDefault();
    const content = text.trim();
    if (!content || answer !== null) return;
    setMessages((all) => [...all, { role: "user", content }]);
    setText("");
    setError("");
    setAnswer("");
    try {
      const response = await fetch(`/api/quick/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: content }),
      });
      if (!response.ok || !response.body) throw new Error();
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      let finished = false;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const lines = (buffer + value).split("\n");
        buffer = lines.pop()!;
        for (const line of lines) {
          const sent: { delta?: string; done?: string; error?: string } = JSON.parse(line);
          const { delta } = sent;
          if (delta) setAnswer((so) => (so ?? "") + delta);
          if (sent.done !== undefined) setMessages((all) => [...all, { role: "assistant", content: sent.done! }]);
          if (sent.error) setError(sent.error);
          finished ||= sent.done !== undefined || Boolean(sent.error);
        }
      }
      if (!finished) throw new Error();
    } catch {
      setError(tr("Lost the connection. Reload to see whether the answer arrived."));
    }
    setAnswer(null);
  }

  return (
    <div className="space-y-4">
      {messages.map((message, i) => (
        <div key={i} className={message.role === "user" ? "bg-muted ml-8 rounded-lg p-3 text-sm" : "text-sm"}>
          <span className="sr-only">{message.role === "user" ? <T k={"You"} /> : <T k={"Plenum"} />}: </span>
          <MessageText text={message.content} />
        </div>
      ))}
      {answer !== null && <div className="text-sm">{answer ? <MessageText text={answer} /> : <T k={"Thinking…"} />}</div>}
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
        <Button type="submit" disabled={answer !== null || !text.trim()}><T k="Send" /></Button>
      </form>
    </div>
  );
}
