"use client";

import { Square } from "lucide-react";
import Link from "next/link";
import { Fragment, useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";

import { msg } from "@/lib/i18n";
import { T, useT } from "@/lib/i18n/client";
import { Display } from "@/components/display";
import { Button } from "@/components/ui/button";
import { ASK_AI, FILES_CHANGED, OPEN_CONVERSATION, PREFILL } from "@/lib/files/signals";
import type { Message, Partial, QueuedItem, StoredEvent } from "@/lib/runs/events";
import type { Rewound } from "@/lib/runs/rewind";
import { toolLabel } from "@/lib/ui/chat";
import { problem } from "@/lib/ui/problem";
import { SHORTCUTS, useShortcut } from "@/lib/ui/shortcuts";
import { readStored, useStored, writeStored } from "@/lib/ui/stored";
import { scoped } from "@/lib/ui/scope";
import { takeShared } from "@/lib/share-target";
import { parseCommand, withCommand, type Mode } from "@/lib/commands";

import { AttachButton, AttachmentTray, Thumbnail, useAttachments, useVision } from "./attachments";
import { AlertPrompt } from "./alert-prompt";
import { CompareStart } from "./compare";
import { MemoryCard, useNotes } from "./memory-card";
import { MentionButton, useMentions, type ProjectFiles } from "./mentions";
import { MessageText, type FileLinks } from "./message";
import { Plans } from "./plans";
import { ProofCard } from "./proof-card";
import { Queue } from "./queue";
import { useSavedPrompts } from "./saved-prompts";
import { VoiceButton } from "./voice";
import { RunChanges, useUndo } from "./run-changes";
import { ThreadHeader, threadOf, threadsOf, ThreadRow } from "./threads";
import { RuleSuggestion } from "./rule-suggestion";

const ENDED = { done: msg("Run finished."), failed: msg("Run failed."), stopped: msg("Run stopped.") };

/** Shown in an empty conversation; choosing one only fills the message box. */
const EXAMPLES = [
  msg("Explain how this project is put together."),
  msg("Run the tests and fix what fails."),
  msg("Find a bug and suggest a fix."),
];

type Props = {
  /** Only the owner makes public links. */
  owner: boolean;
  projectId: string;
  /** Undefined: a new task, created by its first message. The chat is remounted when it changes. */
  conversationId?: string;
  /** The checkout the task works in. */
  scope: string;
  /** A message of this chat went to a conversation, maybe a new one. */
  onStarted: (id: string, title: string) => void;
  hasModels: boolean;
  /** `provider/model`, for comparing two. */
  models: string[];
  /** Where the editor area's Plan tab wants the plan. */
  planTarget: HTMLElement | null;
  onPlanChange: (open: boolean) => void;
  onShowPlan: () => void;
  onShowChanges?: () => void;
  /** The repository's files, for `@` mentions. */
  files: ProjectFiles;
  /** Undefined in vibe mode, which has no editor or diffs to go to. */
  onOpenFile?: (path: string) => void;
};

function ShareButton({ projectId, conversationId }: { projectId: string; conversationId: string }) {
  const tr = useT();
  const [result, setResult] = useState<string>();
  async function share() {
    const response = await fetch(`/api/projects/${projectId}/share?conversation=${conversationId}`, { method: "POST" }).catch(() => null);
    if (!response?.ok) return setResult(tr("Could not make a link."));
    const { url } = (await response.json()) as { url: string };
    // Without a clipboard, as over plain http, the link is shown to copy by hand.
    const copied = await navigator.clipboard?.writeText(url).then(() => true, () => false);
    setResult(copied ? tr("Link copied. Anyone with it can read this conversation.") : url);
  }
  return (
    <>
      {result && <span role="status" className="min-w-0 break-all select-all">{result}</span>}
      <button
        type="button" className="hover:text-foreground underline" onClick={() => void share()}
        title={tr("Makes a public, read-only link to the conversation as it is now. Revoke it in the project's settings.")}
      >
        <T k="Share" />
      </button>
    </>
  );
}

export function Chat({ owner, projectId, conversationId, scope, onStarted, hasModels, models, planTarget, onPlanChange, onShowPlan, onShowChanges, files, onOpenFile }: Props) {
  const tr = useT();
  const [events, setEvents] = useState<StoredEvent[]>([]);
  const [partial, setPartial] = useState<Partial>(null);
  const [queued, setQueued] = useState<QueuedItem[]>([]);
  // Kept in the browser, so leaving the page does not lose a half-written message.
  const draftKey = `plenum:draft:${projectId}:${conversationId ?? "new"}`;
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
  const prompts = useSavedPrompts({ draft, setDraft });
  const links: FileLinks | undefined = onOpenFile && { paths: files.paths ?? [], onOpen: onOpenFile };
  const vision = useVision(projectId, attachments.images.length > 0);
  const blind = vision?.sees === false;
  /** False while a stored conversation is being replayed, so old runs raise no notice. */
  const live = useRef(!conversationId);
  const list = useRef<HTMLOListElement>(null);
  /** Follow new messages unless the user has scrolled up. */
  const follow = useRef(true);
  const running = events.findLast((e) => e.type === "status")?.status === "running";
  const undo = useUndo(projectId, scope, running);
  const memory = useNotes(projectId, events.findLast((e) => e.type === "memory")?.id);
  const [openThread, setOpenThread] = useState<string>();
  const threads = threadsOf(events, running);
  const thread = openThread ? threads.get(openThread) : undefined;
  // What helpers did shows in their own threads.
  const visible = events.filter((e) => (thread ? threadOf(e) === thread.id : !threadOf(e)));
  // Instructions added mid-run do not change what the run was asked to do.
  const lastUser = events.findLast((e): e is Extract<StoredEvent, { type: "user" }> => e.type === "user" && !e.steered);
  // A plan waits to be reviewed until the next message is sent.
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
        if (live.current && event.type === "status") setNotice(event.status === "running" ? "" : tr(ENDED[event.status]));
        setEvents((all) => (all.some((e) => e.id === event.id) ? all : [...all, event]));
      }
    };
    return () => source.close();
  }, [projectId, conversationId, tr]);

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

  const stop = () => void fetch(scoped(`/api/projects/${projectId}/stop`, conversationId ?? ""), { method: "POST" });
  useShortcut("stop", () => running && stop());
  useShortcut("planMode", () => {
    const { mode, text } = parseCommand(draft);
    setDraft(withCommand(mode === "plan" ? "implement" : "plan", text));
  });

  const empty = !draft.trim() && !attachments.images.length;

  function send(event: FormEvent) {
    event.preventDefault();
    void submit(running ? "steer" : undefined);
  }

  /** `kind` queues the message for a busy project; without it, a run starts now. */
  async function submit(kind?: "steer" | "next") {
    const { images, busy } = attachments;
    if (sending || busy || blind || empty) return;
    if (thread) return tell();
    setSending(true);
    const extras = { images: images.map(({ name, data }) => ({ name, data })) };
    const { mode, text } = parseCommand(draft);
    if (await start(text, mode, extras, kind)) {
      setDraft("");
      attachments.clear();
    }
    setSending(false);
  }

  /** To the open thread: at its next step, or through the orchestrator once it has finished. */
  async function tell() {
    const text = draft.trim();
    if (!thread || !text) return;
    setSending(true);
    setError("");
    if (thread.status === "working") {
      if (await threadAction(thread.id, { message: text })) {
        setDraft("");
        setNotice(tr("Sent to the thread."));
      }
    } else if (await start(tr("For thread {id} ({title}): {text}", { id: thread.id, title: thread.title, text: text }), "implement", {}, running ? "steer" : undefined)) {
      setDraft("");
      setOpenThread(undefined);
    }
    setSending(false);
  }

  async function threadAction(id: string, body: { stop?: true; message?: string }) {
    const response = await fetch(`/api/projects/${projectId}/threads/${id}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversationId, ...body }),
    }).catch(() => null);
    if (!response?.ok) setError(await problem(response, tr("Could not reach the thread")));
    return Boolean(response?.ok);
  }

  async function start(
    message: string, mode: Mode,
    extras: { images?: { name: string; data: string }[]; imageIds?: string[]; planId?: string } = {},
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
    // A plan is not queued: the queue would keep only the words.
    if (!kind && !extras.planId && response?.status === 409) response = await post("queue");
    if (!response?.ok) {
      setError(await problem(response, kind ? tr("Could not send the message") : tr("Could not start the run")));
      return false;
    }
    const { conversationId: id } = (await response.json()) as { conversationId: string };
    onStarted(id, (message.trim() || tr("See the attached image.")).slice(0, 80));
    return true;
  }

  // Ask AI in the editor. A message that cannot be sent stays in the box.
  useEffect(() => {
    const ask = async (event: Event) => {
      const { detail } = event as CustomEvent<string>;
      if (!(await start(detail, "implement"))) setDraft(detail);
    };
    window.addEventListener(ASK_AI, ask);
    return () => window.removeEventListener(ASK_AI, ask);
  });

  const addToDraft = (text: string) => setDraft(draft.trim() ? `${draft}\n\n${text}` : text);
  useEffect(() => {
    const prefill = (event: Event) => addToDraft((event as CustomEvent<string>).detail);
    window.addEventListener(PREFILL, prefill);
    return () => window.removeEventListener(PREFILL, prefill);
  });

  // What another app shared, once this project was picked for it.
  const addImages = attachments.add;
  useEffect(() => {
    void takeShared(projectId).then((shared) => {
      if (!shared) return;
      if (shared.text) {
        const key = `plenum:draft:${projectId}:${conversationId ?? "new"}`;
        writeStored(key, [readStored(key, ""), shared.text].filter(Boolean).join("\n\n"));
      }
      if (shared.files.length) void addImages(shared.files);
    }).catch(() => {});
  }, [projectId, conversationId, addImages]);

  const [rewinding, setRewinding] = useState(false);

  async function editLast(options: { force?: boolean; keepFiles?: boolean } = {}) {
    if (!conversationId) return;
    if (!options.force && !options.keepFiles && !window.confirm(
      tr("Edit your last message? The file changes its run made are undone, and the replies to it are removed."),
    )) return;
    setError("");
    setRewinding(true);
    const response = await fetch(scoped(`/api/projects/${projectId}/rewind`, conversationId), {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(options),
    }).catch(() => null);
    const body = (await response?.json().catch(() => null)) as
      (Rewound & { edited?: string[]; error?: string }) | null;
    setRewinding(false);
    if (body?.edited) {
      const list = body.edited.slice(0, 10).join("\n");
      if (window.confirm(tr("These files were edited after the run:\n{list}\n\nUndo anyway and lose those edits?", { list: list }))) {
        await editLast({ ...options, force: true });
      }
      return;
    }
    if (!response?.ok || !body) {
      const reason = body?.error ?? tr("Could not take back the message.");
      // A commit or a newer run in the same checkout: the message can still be changed.
      if (reason.includes("undone") && window.confirm(tr("{reason}\n\nEdit the message and keep the files as they are?", { reason: reason }))) {
        await editLast({ keepFiles: true });
      } else setError(reason);
      return;
    }
    const { text = "", mode, imageIds = [], from = 0 } = body;
    setEvents((all) => all.filter((e) => e.id < from));
    setDraft(withCommand(mode, draft.trim() ? `${text}\n\n${draft}` : text));
    for (const id of imageIds) await attachAgain(id, "image");
    input.current?.focus();
  }

  const [branching, setBranching] = useState(false);

  /** A new task that continues from this message, with the original kept. */
  async function branchFrom(eventId: number, step = false) {
    setError("");
    setBranching(true);
    const response = await fetch(`/api/projects/${projectId}/branch`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversationId, eventId, step }),
    }).catch(() => null);
    setBranching(false);
    if (!response?.ok) return setError(await problem(response, tr("Could not branch the conversation")));
    const { conversationId: id, title, draft: text } =
      (await response.json()) as { conversationId: string; title: string; draft: string };
    if (text) writeStored(`plenum:draft:${projectId}:${id}`, text);
    window.dispatchEvent(new CustomEvent(OPEN_CONVERSATION, { detail: { id, title } }));
  }

  /** How many steps of the replay are shown; null shows the whole chat. */
  const [replay, setReplayAt] = useState<{ of: string | undefined; at: number } | null>(null);
  const setReplay = (at: number | null) => setReplayAt(at === null ? null : { of: conversationId, at });
  const stops = visible.filter((e) => ["user", "text", "tool", "screenshot", "display"].includes(e.type));
  const replaying = replay !== null && replay.of === conversationId && !running && !thread && stops.length > 0;
  const at = replaying ? Math.min(Math.max(replay.at, 1), stops.length) : 0;
  const after = replaying ? stops[at] : undefined;
  const shown = after ? visible.filter((e) => e.id < after.id) : visible;

  const branchButton = (eventId: number) => !running && !replaying && (
    <div className="-mt-2 text-right opacity-60 hover:opacity-100 focus-within:opacity-100">
      <Button
        type="button" size="sm" variant="ghost" disabled={branching} className="text-muted-foreground h-6 px-2 text-xs"
        title={tr("Try another approach from here, in a new task")} onClick={() => void branchFrom(eventId)}
      >
        <T k="Branch" />
      </Button>
    </div>
  );

  async function queueAction(item: QueuedItem, method: "POST" | "DELETE") {
    setError("");
    const response = await fetch(`/api/projects/${projectId}/queue/${item.id}`, { method }).catch(() => null);
    if (!response?.ok) setError(await problem(response, tr("Could not change the message")));
    return Boolean(response?.ok);
  }

  /** Back into the message box, after whatever is already written there. */
  async function editQueued(item: QueuedItem) {
    if (!(await queueAction(item, "DELETE"))) return;
    setDraft(draft.trim() ? `${draft}\n\n${item.text}` : withCommand(item.mode, item.text));
    for (const id of item.imageIds) await attachAgain(id, "image");
    input.current?.focus();
  }

  async function attachAgain(id: string, name: string) {
    const response = await fetch(`/api/projects/${projectId}/images/${id}`).catch(() => null);
    if (!response?.ok) return setError(await problem(response, tr("Could not load the image")));
    const blob = await response.blob();
    await attachments.add([new File([blob], name, { type: blob.type })]);
    input.current?.focus();
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col gap-2" {...attachments.drop}>
      {attachments.dragging && (
        <div className="bg-background/85 border-primary pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-lg border-2 border-dashed text-sm font-medium">
          <T k="Drop images to attach" />
        </div>
      )}
      {conversationId && (
        <div className="text-muted-foreground flex items-center justify-end gap-3 text-xs">
          {owner && <ShareButton key={conversationId} projectId={projectId} conversationId={conversationId} />}
          {!thread && !running && (
            <button type="button" className="hover:text-foreground underline" onClick={() => setReplay(replaying ? null : 1)}>
              {replaying ? <T k={"Close replay"} /> : <T k={"Replay"} />}
            </button>
          )}
          <a className="hover:text-foreground underline" href={`/api/projects/${projectId}/export?conversation=${conversationId}`}><T k="Export" /></a>
        </div>
      )}
      {thread && (
        <ThreadHeader
          thread={thread} onBack={() => setOpenThread(undefined)}
          onStop={() => void threadAction(thread.id, { stop: true })}
        />
      )}
      {!thread && running && [...threads.values()].filter((t) => t.status === "working").map((t) => (
        <ThreadRow key={t.id} thread={t} onOpen={setOpenThread} />
      ))}
      <ol
        ref={list} className="min-h-0 flex-1 space-y-3 overflow-auto" aria-live="polite"
        onScroll={({ currentTarget: el }) => {
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
          setAway(!follow.current);
        }}
      >
        {!conversationId && (
          <li className="space-y-2 text-sm">
            <p className="font-semibold"><T k="What should Plenum do?" /></p>
            <p className="text-muted-foreground">
              <T k="Each task gets a branch and sandbox of its own, so you can start another while one runs. Describe a change or ask a question. Start with /plan to review a plan before any file changes." />
            </p>
            {EXAMPLES.map((example) => (
              <Button
                key={example} type="button" variant="outline" size="sm"
                className="h-auto w-full justify-start py-1.5 text-left whitespace-normal"
                onClick={() => { setDraft(tr(example)); input.current?.focus(); }}
              >
                {tr(example)}
              </Button>
            ))}
          </li>
        )}
        {shown.map((e, i) => {
          // A call and the result right after it read as one step.
          const previous = shown[i - 1];
          if (e.type === "tool_result" && previous?.type === "tool" && previous.agent === e.agent) return null;
          const next = shown[i + 1];
          if (e.type === "thread") {
            // One line per thread, where it started, showing how it stands now.
            if (shown.findIndex((v) => v.type === "thread" && v.threadId === e.threadId) !== i) return null;
            return <li key={e.id}><ThreadRow thread={threads.get(e.threadId)!} onOpen={setOpenThread} /></li>;
          }
          if (e.type === "plan") {
            return (
              <li key={e.id}>
                <Button type="button" variant="outline" size="sm" onClick={onShowPlan}><T k="Plan: {title}" v={{ title: e.title }} /></Button>
              </li>
            );
          }
          if (e.type === "tool") {
            const result = next?.type === "tool_result" && next.agent === e.agent ? next : undefined;
            // The step a replay stands on is open.
            const current = replaying && stops[at - 1].id === e.id;
            return <Step key={`${e.id}${current}`} call={e} result={result} open={current} />;
          }
          if (e.type === "changes") {
            return (
              <RunChanges
                key={e.id} projectId={projectId} scope={scope} event={e} state={undo.state} reload={undo.reload}
                onReview={onShowChanges}
              />
            );
          }
          if (e.type === "screenshot") {
            const name = tr("Screenshot of {path}", { path: e.path });
            return (
              <li key={e.id} className="space-y-1">
                <p className="text-muted-foreground truncate text-xs">
                  <T k="{agent} looked at {path}{a2}" v={{ agent: e.agent, path: e.path, a2: e.screen === "phone" && tr(" on a phone screen") }} />
                </p>
                {/* The shape is set up front, so the list does not jump when the image loads. */}
                <Thumbnail
                  name={name} src={`/api/projects/${projectId}/images/${e.imageId}`}
                  onReuse={() => void attachAgain(e.imageId, name)}
                  className={e.screen === "phone" ? "aspect-[390/844] h-56" : "aspect-[1024/640] w-full max-w-sm"}
                />
              </li>
            );
          }
          if (e.type === "display") return <li key={e.id}><Display path={e.path} blocks={e.blocks} /></li>;
          if (e.type === "proof") return <ProofCard key={e.id} projectId={projectId} event={e} />;
          if (e.type === "memory") return <MemoryCard key={e.id} projectId={projectId} event={e} {...memory} />;
          if (e.type === "user" && e.images) {
            return (
              <li key={e.id} className="bg-primary/10 ml-6 space-y-2 rounded-2xl rounded-br-sm px-3.5 py-2.5 text-sm">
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
                {!thread && branchButton(e.id)}
              </li>
            );
          }
          const entry = e.type === "user" && e.mode && e.mode !== "implement"
            ? <Entry key={e.id} event={{ ...e, text: withCommand(e.mode, e.text) }} files={links} />
            : <Entry key={e.id} event={e} files={links} />;
          if (thread || running || (e.type !== "user" && e.type !== "text")) return entry;
          return <Fragment key={e.id}>{entry}<li>{branchButton(e.id)}</li></Fragment>;
        })}
        {!thread && !running && !replaying && lastUser && !queued.length && (
          <li className="text-right">
            <Button type="button" size="sm" variant="ghost" className="text-muted-foreground h-6 px-2 text-xs" disabled={rewinding} onClick={() => void editLast()}>
              {rewinding ? <T k={"Taking back…"} /> : <T k={"Edit last message"} />}
            </Button>
          </li>
        )}
        {partial && !thread && (
          <li className="text-sm">
            <Who agent={partial.agent} model={partial.model} />
            <MessageText text={partial.text} />
          </li>
        )}
        {running && <Working />}
      </ol>
      {replaying && (
        <div role="group" aria-label={tr("Replay")} className="bg-card flex flex-wrap items-center gap-2 rounded-md border p-2 text-sm">
          <Button type="button" size="sm" variant="outline" disabled={at <= 1} onClick={() => setReplay(at - 1)}><T k="Back" /></Button>
          <Button type="button" size="sm" variant="outline" disabled={at >= stops.length} onClick={() => setReplay(at + 1)}><T k="Next" /></Button>
          <input
            type="range" aria-label={tr("Step")} min={1} max={stops.length} value={at}
            className="min-w-24 flex-1" onChange={(e) => setReplay(Number(e.target.value))}
          />
          <span className="text-muted-foreground tabular-nums"><T k="{at} of {length}" v={{ at: at, length: stops.length }} /></span>
          <Button
            type="button" size="sm" disabled={branching}
            title={tr("Start a new task with the chat and files as they were here")}
            onClick={() => void branchFrom(stops[at - 1].id, true)}
          >
            {branching ? <T k={"Restarting…"} /> : <T k={"Restart from here"} />}
          </Button>
        </div>
      )}
      {away && (
        <Button
          type="button" variant="secondary" size="sm" className="self-center"
          onClick={() => list.current?.scrollTo(0, list.current.scrollHeight)}
        >
          <T k="Jump to latest" />
        </Button>
      )}
      {offline && <p role="status" className="text-muted-foreground text-sm"><T k="Connection lost. Reconnecting…" /></p>}
      {running && <AlertPrompt />}
      {!hasModels && (
        <p role="alert" className="text-destructive text-sm">
          <T k="No models available. <0>Add a model key</0> to run agents." c={[<Link key="0" className="underline" href="/settings" />]} />
        </p>
      )}
      {openPlan && (
        <Button type="button" variant="outline" onClick={onShowPlan}><T k="Review plan" /></Button>
      )}
      {planTarget && createPortal(
        <Plans
          projectId={projectId} latest={plan?.planId} busy={running || sending}
          changed={events.findLast((e) => e.type === "plan" || e.type === "status" || e.type === "thread")?.id ?? 0}
          // The design the plan was made from is shown again.
          onBuild={(planId) =>
            start(tr("Build the plan"), "implement", { planId, imageIds: lastUser?.images?.map((image) => image.id) })}
        />,
        planTarget,
      )}
      {notice && createPortal(
        <div role="status" className="bg-popover fixed top-2 left-1/2 z-50 -translate-x-1/2 whitespace-nowrap flex items-center gap-3 rounded-md border px-3 py-2 text-sm shadow-lg">
          {notice}
          <Button type="button" size="sm" variant="ghost" onClick={() => setNotice("")}><T k="Dismiss" /></Button>
        </div>,
        document.body,
      )}
      {error && <p role="alert" className="text-destructive">{tr(error)}</p>}
      {!conversationId && models.length > 1 && (
        <CompareStart
          projectId={projectId} models={models} draft={draft}
          onStarted={(id) => {
            setDraft("");
            window.dispatchEvent(new CustomEvent(OPEN_CONVERSATION, { detail: { id, title: draft.slice(0, 80) } }));
          }}
        />
      )}
      <RuleSuggestion projectId={projectId} />
      <Queue
        items={queued} running={running} onEdit={(item) => void editQueued(item)}
        onSend={(item) => void queueAction(item, "POST")} onRemove={(item) => void queueAction(item, "DELETE")}
      />
      <form
        onSubmit={send}
        className="bg-card border-input focus-within:border-ring focus-within:ring-ring/25 flex flex-wrap items-center justify-end gap-1 rounded-xl border p-1.5 shadow-sm transition-shadow focus-within:ring-[3px]"
      >
        <AttachmentTray
          projectId={projectId} images={attachments.images} vision={vision} problem={attachments.problem}
          busy={attachments.busy} onRemove={attachments.remove}
        />
        {mentions.chips}
        <div className="relative w-full">
          {mentions.popup}
          {prompts.popup}
          <textarea
            ref={input} aria-label={tr("Message")} value={draft} rows={3}
            required={!attachments.images.length} onPaste={attachments.onPaste}
            placeholder={thread
              ? tr("Write to this thread…")
              : running ? tr("Add to this run…") : tr("Message Plenum. @ adds a file, / a command or saved prompt.")}
            {...mentions.inputProps}
            onKeyDown={(e) => {
              if (mentions.onKey(e) || prompts.onKey(e) || e.key !== "Enter" || !(e.ctrlKey || e.metaKey)) return;
              e.preventDefault();
              if (e.shiftKey && running) void submit("next");
              else e.currentTarget.form?.requestSubmit();
            }}
            className="block w-full resize-none border-0 bg-transparent! p-2 text-sm shadow-none! outline-none"
          />
        </div>
        <MentionButton onClick={mentions.start} />
        <AttachButton onPick={(files) => void attachments.add(files)} />
        <VoiceButton onText={(text) => setDraft(draft.trim() ? `${draft.trimEnd()} ${text}` : text)} onError={setError} />
        <span className="text-muted-foreground mr-auto text-xs" title={tr("/plan: {label}", { label: SHORTCUTS.planMode.label })}>
          {parseCommand(draft).mode !== "implement" && tr("/{mode}: nothing gets changed", { mode: parseCommand(draft).mode })}
        </span>
        {running && !thread ? (
          // Together, so that they wrap as one row in a narrow panel.
          <div className="flex gap-2">
            <Button type="button" variant="outline" title={SHORTCUTS.stop.label} onClick={stop}>
              <Square aria-hidden className="fill-current" />
              <T k="Stop" />
            </Button>
            <Button
              type="button" variant="outline" disabled={sending || attachments.busy || blind || empty}
              title={tr("Start this when the current run finishes (Ctrl/⌘+Shift+Enter)")} onClick={() => void submit("next")}
            >
              <T k="Queue" />
            </Button>
            <Button
              type="submit" disabled={sending || attachments.busy || blind || empty}
              title={tr("The agents read this at their next step (Ctrl/⌘+Enter)")}
            >
              {sending ? <T k={"Sending…"} /> : <T k={"Add to run"} />}
            </Button>
          </div>
        ) : (
          <Button type="submit" title={tr("Send (Ctrl/⌘+Enter)")} disabled={sending || attachments.busy || blind}>{sending ? <T k={"Sending…"} /> : <T k={"Send"} />}</Button>
        )}
      </form>
    </div>
  );
}

const Who = ({ agent, model }: { agent: string; model: string }) => (
  <p className="text-muted-foreground mb-1 text-xs"><span className="text-foreground font-medium">{agent}</span> · {model}</p>
);

const Steered = () => <p className="text-muted-foreground mb-1 text-xs"><T k="Added during the run" /></p>;

type Call = Extract<StoredEvent, { type: "tool" }>;
type Result = Extract<StoredEvent, { type: "tool_result" }>;

/** One tool call, closed until asked for. */
function Step({ call, result, open }: { call: Call; result?: Result; open?: boolean }) {
  const failed = result && !result.ok;
  return (
    <li className="text-xs">
      <details open={open}>
        <summary className={`cursor-pointer truncate ${failed ? "text-destructive" : "text-muted-foreground"}`}>
          {call.agent}: {toolLabel(call.tool, call.input)}{failed && <T k={" (failed)"} />}
        </summary>
        <pre className="bg-muted mt-1 max-h-64 overflow-auto rounded-md p-2 whitespace-pre-wrap">
          {call.input}
          {result && `\n\n${result.output}`}
        </pre>
      </details>
      {result?.sources && <Sources urls={result.sources} />}
    </li>
  );
}

/** The web pages a step read or found, shown without opening it. */
function Sources({ urls }: { urls: string[] }) {
  const tr = useT();
  return (
    <ul className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 pl-3" aria-label={tr("Sources")}>
      {urls.map((url) => (
        <li key={url} className="max-w-full truncate">
          <a href={url} target="_blank" rel="noreferrer" title={url} className="underline underline-offset-2">
            {URL.parse(url)?.hostname.replace(/^www\./, "") ?? url}
          </a>
        </li>
      ))}
    </ul>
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
      <span className="animate-pulse"><T k="Working…" /></span>{" "}
      <span aria-hidden>{seconds > 2 && `${seconds}s`}</span>
      {seconds >= 30 && <span className="block text-xs"><T k="Still going. Press Stop to end the run." /></span>}
    </li>
  );
}

function Entry({ event, files }: { event: StoredEvent; files?: FileLinks }) {
  const tr = useT();
  switch (event.type) {
    case "user":
      return (
        <li className="bg-primary/10 ml-auto w-fit max-w-[calc(100%-1.5rem)] rounded-2xl rounded-br-sm px-3.5 py-2.5 text-sm">
          {event.steered && <Steered />}
          <MessageText text={event.text} files={files} />
        </li>
      );
    case "text":
      return (
        <li className="text-sm">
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
              {event.agent}: {event.ok ? <T k={"result"} /> : <T k={"failed"} />}
            </summary>
            <pre className="bg-muted mt-1 max-h-64 overflow-auto rounded-md p-2 whitespace-pre-wrap">{event.output}</pre>
          </details>
          {event.sources && <Sources urls={event.sources} />}
        </li>
      );
    case "notice":
      return <li role="status" className={event.failed ? "text-destructive text-sm" : "text-sm italic"}>{event.text}</li>;
    case "status":
      return event.status === "stopped" ? <li className="text-sm italic"><T k="Stopped." /></li> : null;
    case "undo":
      return (
        <li role="status" className="text-sm italic">
          <T k="{a0} a run’s changes to {count} {a2}." v={{ a0: event.redo ? tr("Restored") : tr("Undid"), count: event.count, a2: event.count === 1 ? tr("file") : tr("files") }} />
        </li>
      );
    // RunChanges and MemoryCard show these.
    case "changes":
    case "memory":
    case "screenshot":
    case "display":
    case "proof":
    // Tool calls are Steps. PlanApproval offers the plan, which is already listed as an answer.
    case "tool":
    case "plan":
      return null;
  }
}
