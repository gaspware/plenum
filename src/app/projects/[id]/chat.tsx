"use client";

import { Square } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";

import { Button } from "@/components/ui/button";
import { ASK_AI, FILES_CHANGED, OPEN_CONVERSATION } from "@/lib/files/signals";
import { onAlertClick } from "@/lib/alerts/browser";
import type { Message, Partial, QueuedItem, StoredEvent } from "@/lib/runs/events";
import { toolLabel } from "@/lib/ui/chat";
import { problem } from "@/lib/ui/problem";
import { SHORTCUTS, useShortcut } from "@/lib/ui/shortcuts";
import { useStored, writeStored } from "@/lib/ui/stored";

import { AttachButton, AttachmentTray, Thumbnail, useAttachments, useVision } from "./attachments";
import { AlertPrompt } from "./alert-prompt";
import { MemoryCard, useNotes } from "./memory-card";
import { MentionButton, useMentions, type ProjectFiles } from "./mentions";
import { MessageText, type FileLinks } from "./message";
import { PlanApproval } from "./plan";
import { Queue } from "./queue";
import { RunChanges, useUndo } from "./run-changes";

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
  onShowChanges: () => void;
  /** The repository's files, for `@` mentions. */
  files: ProjectFiles;
  onOpenFile: (path: string) => void;
};

export function Chat({ projectId, initialConversations, linked, hasModels, planTarget, onPlanChange, onShowPlan, onShowChanges, files, onOpenFile }: Props) {
  const [conversations, setConversations] = useState(initialConversations);
  // Undefined: a new conversation, created by its first message.
  const [conversationId, setConversationId] = useState<string | undefined>(
    initialConversations.find((c) => c.id === linked)?.id ?? initialConversations[0]?.id,
  );
  const [events, setEvents] = useState<StoredEvent[]>([]);
  const [partial, setPartial] = useState<Partial>(null);
  const [queued, setQueued] = useState<QueuedItem[]>([]);
  // Kept in the browser, so leaving the page does not lose a half-written message.
  const draftKey = `plenum:draft:${projectId}`;
  const draft = useStored(draftKey, "");
  const setDraft = (value: string) => writeStored(draftKey, value);
  const [away, setAway] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [sending, setSending] = useState(false);
  const [offline, setOffline] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const attachments = useAttachments();
  const mentions = useMentions({ input, draft, setDraft, ...files });
  const links: FileLinks = { paths: files.paths ?? [], onOpen: onOpenFile };
  const vision = useVision(projectId, attachments.images.length > 0);
  const blind = vision?.sees === false;
  /** False while a stored conversation is being replayed, so old runs raise no notice. */
  const live = useRef(!initialConversations.length);
  const list = useRef<HTMLOListElement>(null);
  /** Follow new messages unless the user has scrolled up. */
  const follow = useRef(true);
  const running = events.findLast((e) => e.type === "status")?.status === "running";
  const undo = useUndo(projectId, running);
  const memory = useNotes(projectId, events.findLast((e) => e.type === "memory")?.id);
  const [chosenPlanMode, setPlanMode] = useState<boolean>();
  // Instructions added mid-run do not change what the run was asked to do.
  const lastUser = events.findLast((e): e is Extract<StoredEvent, { type: "user" }> => e.type === "user" && !e.steered);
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
      if ("queue" in message) {
        setQueued(message.queue);
      } else if ("partial" in message) {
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
  const changed = events.findLast((e) => e.type === "tool_result" || e.type === "status" || e.type === "undo")?.id;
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
    setQueued([]);
    setPlanMode(undefined);
    setError("");
    setNotice("");
    setOffline(false);
    live.current = !id;
    follow.current = true;
    setAway(false);
  }

  const empty = !draft.trim() && !attachments.images.length;

  function send(event: FormEvent) {
    event.preventDefault();
    void submit(running ? "steer" : undefined);
  }

  /** `kind` queues the message for a busy project; without it, a run starts now. */
  async function submit(kind?: "steer" | "next") {
    const { images, busy } = attachments;
    if (sending || busy || blind || empty) return;
    setSending(true);
    const extras = { images: images.map(({ name, data }) => ({ name, data })) };
    if (await start(draft, planMode ? "plan" : "implement", extras, kind)) {
      setDraft("");
      attachments.clear();
    }
    setSending(false);
  }

  async function start(
    message: string, mode: "plan" | "implement",
    extras: { images?: { name: string; data: string }[]; imageIds?: string[] } = {},
    kind?: "steer" | "next",
  ) {
    setError("");
    const post = (to: "runs" | "queue") => fetch(`/api/projects/${projectId}/${to}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message, mode, conversationId, kind, ...extras }),
    }).catch(() => null);
    let response = await post(kind ? "queue" : "runs");
    // Another conversation's run has the project: wait in line instead of failing.
    if (!kind && response?.status === 409) response = await post("queue");
    if (!response?.ok) {
      setError(await problem(response, kind ? "Could not send the message" : "Could not start the run"));
      return false;
    }
    const { conversationId: id } = (await response.json()) as { conversationId: string };
    setConversations((all) => (all.some((c) => c.id === id) ? all : [{ id, title: (message.trim() || "See the attached image.").slice(0, 80) }, ...all]));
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

  // A click on an alert while this project is already open.
  useEffect(() => onAlertClick((id) => {
    const known = conversations.find((c) => c.id === id);
    window.dispatchEvent(new CustomEvent(OPEN_CONVERSATION, { detail: known ?? { id, title: "Latest run" } }));
  }));

  // Ask AI in the editor. A message that cannot be sent stays in the box.
  useEffect(() => {
    const ask = async (event: Event) => {
      const { detail } = event as CustomEvent<string>;
      if (!(await start(detail, planMode ? "plan" : "implement"))) setDraft(detail);
    };
    window.addEventListener(ASK_AI, ask);
    return () => window.removeEventListener(ASK_AI, ask);
  });

  async function queueAction(item: QueuedItem, method: "POST" | "DELETE") {
    setError("");
    const response = await fetch(`/api/projects/${projectId}/queue/${item.id}`, { method }).catch(() => null);
    if (!response?.ok) setError(await problem(response, "Could not change the message"));
    return Boolean(response?.ok);
  }

  /** Back into the message box, after whatever is already written there. */
  async function editQueued(item: QueuedItem) {
    if (!(await queueAction(item, "DELETE"))) return;
    setDraft(draft.trim() ? `${draft}\n\n${item.text}` : item.text);
    setPlanMode(item.mode === "plan");
    for (const id of item.imageIds) await attachAgain(id, "image");
    input.current?.focus();
  }

  async function attachAgain(id: string, name: string) {
    const response = await fetch(`/api/projects/${projectId}/images/${id}`).catch(() => null);
    if (!response?.ok) return setError(await problem(response, "Could not load the image"));
    const blob = await response.blob();
    await attachments.add([new File([blob], name, { type: blob.type })]);
    input.current?.focus();
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col gap-2" {...attachments.drop}>
      {attachments.dragging && (
        <div className="bg-background/85 border-primary pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-lg border-2 border-dashed text-sm font-medium">
          Drop images to attach
        </div>
      )}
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
        onScroll={({ currentTarget: el }) => {
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
          setAway(!follow.current);
        }}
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
        {events.map((e, i) => {
          // A call and the result right after it read as one step.
          const previous = events[i - 1];
          if (e.type === "tool_result" && previous?.type === "tool" && previous.agent === e.agent) return null;
          const next = events[i + 1];
          if (e.type === "tool") {
            const result = next?.type === "tool_result" && next.agent === e.agent ? next : undefined;
            return <Step key={e.id} call={e} result={result} />;
          }
          if (e.type === "changes") {
            return (
              <RunChanges
                key={e.id} projectId={projectId} event={e} state={undo.state} reload={undo.reload}
                onReview={onShowChanges}
              />
            );
          }
          if (e.type === "memory") return <MemoryCard key={e.id} projectId={projectId} event={e} {...memory} />;
          if (e.type === "user" && e.images) {
            return (
              <li key={e.id} className="bg-muted space-y-2 rounded-md p-3">
                {e.steered && <Steered />}
                <div className="flex flex-wrap gap-2">
                  {e.images.map((image) => (
                    <Thumbnail
                      key={image.id} name={image.name} src={`/api/projects/${projectId}/images/${image.id}`}
                      onReuse={() => void attachAgain(image.id, image.name)}
                    />
                  ))}
                </div>
                <MessageText text={e.text} files={links} />
              </li>
            );
          }
          return <Entry key={e.id} event={e} files={links} />;
        })}
        {partial && (
          <li>
            <Who agent={partial.agent} model={partial.model} />
            <MessageText text={partial.text} />
          </li>
        )}
        {running && <Working />}
      </ol>
      {away && (
        <Button
          type="button" variant="secondary" size="sm" className="self-center"
          onClick={() => list.current?.scrollTo(0, list.current.scrollHeight)}
        >
          Jump to latest
        </Button>
      )}
      {offline && <p role="status" className="text-muted-foreground text-sm">Connection lost. Reconnecting…</p>}
      {running && <AlertPrompt />}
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
            // The design the plan was made from is shown again.
            const extras = { imageIds: lastUser?.images?.map((image) => image.id) };
            if (await start(`Implement this approved plan:\n\n${content}`, "implement", extras)) setPlanMode(false);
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
      <Queue
        items={queued} running={running} onEdit={(item) => void editQueued(item)}
        onSend={(item) => void queueAction(item, "POST")} onRemove={(item) => void queueAction(item, "DELETE")}
      />
      <form onSubmit={send} className="flex flex-wrap items-center justify-end gap-2">
        <AttachmentTray
          projectId={projectId} images={attachments.images} vision={vision} problem={attachments.problem}
          busy={attachments.busy} onRemove={attachments.remove}
        />
        {mentions.chips}
        <div className="relative w-full">
          {mentions.popup}
          <textarea
            ref={input} aria-label="Message" value={draft} rows={3}
            required={!attachments.images.length} onPaste={attachments.onPaste}
            placeholder={running
              ? "Add to this run. Ctrl/⌘+Enter sends, add Shift to queue it for after."
              : "Message Plenum. @ adds a file. Paste or drop images. Ctrl/⌘+Enter sends."}
            {...mentions.inputProps}
            onKeyDown={(e) => {
              if (mentions.onKey(e) || e.key !== "Enter" || !(e.ctrlKey || e.metaKey)) return;
              e.preventDefault();
              if (e.shiftKey && running) void submit("next");
              else e.currentTarget.form?.requestSubmit();
            }}
            className="block w-full rounded-md border p-2"
          />
        </div>
        <MentionButton onClick={mentions.start} />
        <AttachButton onPick={(files) => void attachments.add(files)} />
        <label className="mr-auto flex items-center gap-1 text-sm" title={SHORTCUTS.planMode.label}>
          <input type="checkbox" checked={planMode} onChange={(e) => setPlanMode(e.target.checked)} />
          Plan mode
        </label>
        {running ? (
          // Together, so that they wrap as one row in a narrow panel.
          <div className="flex gap-2">
            <Button type="button" variant="outline" title={SHORTCUTS.stop.label} onClick={stop}>
              <Square aria-hidden className="fill-current" />
              Stop
            </Button>
            <Button
              type="button" variant="outline" disabled={sending || attachments.busy || blind || empty}
              title="Start this when the current run finishes (Ctrl/⌘+Shift+Enter)" onClick={() => void submit("next")}
            >
              Queue
            </Button>
            <Button
              type="submit" disabled={sending || attachments.busy || blind || empty}
              title="The agents read this at their next step (Ctrl/⌘+Enter)"
            >
              {sending ? "Sending…" : "Add to run"}
            </Button>
          </div>
        ) : (
          <Button type="submit" disabled={sending || attachments.busy || blind}>{sending ? "Sending…" : "Send"}</Button>
        )}
      </form>
    </div>
  );
}

const Who = ({ agent, model }: { agent: string; model: string }) => (
  <p className="text-muted-foreground text-xs">{agent} · {model}</p>
);

const Steered = () => <p className="text-muted-foreground mb-1 text-xs">Added during the run</p>;

type Call = Extract<StoredEvent, { type: "tool" }>;
type Result = Extract<StoredEvent, { type: "tool_result" }>;

/** One tool call, closed until asked for. */
function Step({ call, result }: { call: Call; result?: Result }) {
  const failed = result && !result.ok;
  return (
    <li className="text-xs">
      <details>
        <summary className={`cursor-pointer truncate ${failed ? "text-destructive" : "text-muted-foreground"}`}>
          {call.agent}: {toolLabel(call.tool, call.input)}{failed && " (failed)"}
        </summary>
        <pre className="bg-muted mt-1 max-h-64 overflow-auto rounded-md p-2 whitespace-pre-wrap">
          {call.input}
          {result && `\n\n${result.output}`}
        </pre>
      </details>
    </li>
  );
}

/** Seconds since the run was first seen here, so a long one does not look stuck. */
function Working() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <li className="text-muted-foreground text-sm">
      <span className="animate-pulse">Working…</span>{" "}
      <span aria-hidden>{seconds > 2 && `${seconds}s`}</span>
      {seconds >= 30 && <span className="block text-xs">Still going. Press Stop to end the run.</span>}
    </li>
  );
}

function Entry({ event, files }: { event: StoredEvent; files: FileLinks }) {
  switch (event.type) {
    case "user":
      return (
        <li className="bg-muted rounded-md p-3">
          {event.steered && <Steered />}
          <MessageText text={event.text} files={files} />
        </li>
      );
    case "text":
      return (
        <li>
          <Who agent={event.agent} model={event.model} />
          <MessageText text={event.text} />
        </li>
      );
    case "tool_result":
      // A result whose call is not right before it, as after a sub-agent's own steps.
      return (
        <li className="text-xs">
          <details>
            <summary className={`cursor-pointer ${event.ok ? "text-muted-foreground" : "text-destructive"}`}>
              {event.agent}: {event.ok ? "result" : "failed"}
            </summary>
            <pre className="bg-muted mt-1 max-h-64 overflow-auto rounded-md p-2 whitespace-pre-wrap">{event.output}</pre>
          </details>
        </li>
      );
    case "notice":
      return <li role="status" className="text-sm italic">{event.text}</li>;
    case "status":
      return event.status === "stopped" ? <li className="text-sm italic">Stopped.</li> : null;
    case "undo":
      return (
        <li role="status" className="text-sm italic">
          {event.redo ? "Restored" : "Undid"} a run’s changes to {event.count} {event.count === 1 ? "file" : "files"}.
        </li>
      );
    // RunChanges and MemoryCard show these.
    case "changes":
    case "memory":
    // Tool calls are Steps. PlanApproval offers the plan, which is already listed as an answer.
    case "tool":
    case "plan":
      return null;
  }
}
