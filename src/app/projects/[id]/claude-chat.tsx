"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import type { ChatState, Entry } from "@/lib/claude/chat";
import { FILES_CHANGED } from "@/lib/files/signals";
import { problem } from "@/lib/ui/problem";
import { scoped } from "@/lib/ui/scope";

import { MessageText } from "./message";
import { Terminal, type TerminalHandle } from "./terminal";
import { VoiceButton } from "./voice";

const POLL_MS = 1000;
const STYLES: Record<Entry["kind"], string> = {
  user: "bg-muted self-end rounded-lg px-3 py-2",
  text: "",
  tool: "text-muted-foreground rounded-md border px-3 py-2 font-mono text-xs",
  error: "border-destructive/50 bg-destructive/10 rounded-md border px-3 py-2",
};

/** The chat view on Claude Code, signed in with the user's own account. */
export function ClaudeChat({ projectId, scope }: { projectId: string; scope: string }) {
  const tr = useT();
  const url = scoped(`/api/projects/${projectId}/claude`, scope);
  const [chat, setChat] = useState<ChatState>();
  const [draft, setDraft] = useState("");
  const [message, setMessage] = useState("");
  const [signIn, setSignIn] = useState(false);
  const terminal = useRef<TerminalHandle>(null);
  const end = useRef<HTMLDivElement>(null);
  const running = chat?.running ?? false;

  const load = useCallback(async () => {
    const response = await fetch(url).catch(() => null);
    if (response?.ok) setChat((await response.json()) as ChatState);
    else setMessage(await problem(response, tr("Could not reach Claude Code")));
  }, [url, tr]);

  useEffect(() => {
    const first = setTimeout(load, 0);
    if (!running) return () => clearTimeout(first);
    const timer = setInterval(load, POLL_MS);
    return () => {
      clearInterval(timer);
      // What it changed shows in the other panels.
      window.dispatchEvent(new Event(FILES_CHANGED));
    };
  }, [running, load]);

  const count = (chat?.entries.length ?? 0) + (chat?.questions.length ?? 0);
  useEffect(() => {
    // Braces: newer browsers return a promise, which React would take for a cleanup.
    end.current?.scrollIntoView({ block: "nearest" });
  }, [count]);

  async function post(body: object) {
    setMessage("");
    const response = await fetch(url, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    }).catch(() => null);
    if (!response?.ok) {
      setMessage(await problem(response, tr("That did not work")));
      return false;
    }
    setChat((await response.json()) as ChatState);
    return true;
  }

  async function send() {
    const text = draft.trim();
    if (!text || running) return;
    if (await post({ message: text })) setDraft("");
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto text-sm" aria-live="polite">
        {chat && !chat.entries.length && (
          <p className="text-muted-foreground">
            <T k="Claude Code, on your own account. It asks before it changes files or runs commands. Plenum’s budgets and usage page do not count it." />
          </p>
        )}
        {chat?.entries.map((entry, i) => (
          <div key={i} className={`break-words ${STYLES[entry.kind]}`}>
            {entry.kind === "text" || entry.kind === "user" ? <MessageText text={entry.text} />
              : <span className="whitespace-pre-wrap">{entry.text}</span>}
          </div>
        ))}
        {chat?.questions.map((question) => (
          <div key={question.id} role="group" aria-label={tr("Allow {tool}?", { tool: question.tool })} className="rounded-md border-2 p-3">
            <p className="font-semibold"><T k="Allow {tool}?" v={{ tool: question.tool }} /></p>
            <pre className="my-2 max-h-48 overflow-auto text-xs whitespace-pre-wrap">{question.detail}</pre>
            <div className="flex gap-2">
              <Button type="button" size="sm" onClick={() => void post({ question: question.id, allow: true })}><T k="Allow" /></Button>
              <Button type="button" size="sm" variant="outline" onClick={() => void post({ question: question.id, allow: false })}>
                <T k="Deny" />
              </Button>
            </div>
          </div>
        ))}
        {running && !chat?.questions.length && <p role="status" className="text-muted-foreground"><T k="Working…" /></p>}
        <div ref={end} />
      </div>
      {message && <p role="alert" className="text-sm">{message}</p>}
      {signIn && (
        <div className="flex h-72 flex-col rounded-md border p-2">
          <Terminal projectId={projectId} scope={scope} inputRef={terminal} agent="claude" />
        </div>
      )}
      <div className="flex gap-2">
        <Button type="button" variant="ghost" size="sm" aria-pressed={signIn} onClick={() => setSignIn(!signIn)}>
          {signIn ? <T k={"Close sign-in"} /> : <T k={"Sign in"} />}
        </Button>
        <Button type="button" variant="ghost" size="sm" disabled={running || !chat?.entries.length} onClick={() => void post({ reset: true })}>
          <T k="New conversation" />
        </Button>
      </div>
      <form
        className="flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <textarea
          aria-label={tr("Message to Claude Code")} placeholder={tr("Message Claude Code")} rows={3} value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void send();
            }
          }}
          className="bg-background min-w-0 flex-1 rounded-md border px-3 py-2 text-sm"
        />
        <VoiceButton onText={(text) => setDraft((now) => (now.trim() ? `${now.trimEnd()} ${text}` : text))} onError={setMessage} />
        {running ? (
          <Button type="button" variant="outline" onClick={() => void fetch(url, { method: "DELETE" }).then(load)}><T k="Stop" /></Button>
        ) : (
          <Button type="submit" disabled={!draft.trim()}><T k="Send" /></Button>
        )}
      </form>
    </div>
  );
}
