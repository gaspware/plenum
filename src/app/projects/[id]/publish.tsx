"use client";

import { useEffect, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { FILES_CHANGED, OPEN_CONVERSATION } from "@/lib/files/signals";
import { problem } from "@/lib/ui/problem";
import { scoped } from "@/lib/ui/scope";

type OpenIssue = { number: number; title: string; isPull: boolean };
type Status = { behind: number; dirty: boolean; baseBranch: string; pullRequest: string | null };

type Props = { projectId: string; scope: string; active: boolean; ready: boolean; vibe: boolean };

/** Without a checkout (`ready` false), only starting from an issue is offered. */
export function Publish({ projectId, scope, active, ready, vibe }: Props) {
  const [status, setStatus] = useState<Status>();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  /** The action under way, to label its button. */
  const [doing, setDoing] = useState("");
  const [number, setNumber] = useState("");
  const [plan, setPlan] = useState(false);
  const [message, setMessage] = useState("");
  const [stale, setStale] = useState(0);
  const [issues, setIssues] = useState<OpenIssue[]>();

  // Only a convenience: the number can always be typed.
  useEffect(() => {
    if (!active || vibe) return;
    void fetch(scoped(`/api/projects/${projectId}/github`, scope), {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "issues" }),
    }).then(async (response) => response.ok && setIssues(await response.json())).catch(() => {});
  }, [active, vibe, projectId, scope]);

  async function send<T>(payload: object): Promise<T | null> {
    const response = await fetch(scoped(`/api/projects/${projectId}/github`, scope), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }).catch(() => null);
    if (response?.ok) return response.json();
    setNotice(await problem(response, "Request failed"));
    return null;
  }

  const load = async () => setStatus((await send<Status>({ action: "status" })) ?? undefined);

  async function act(action: () => Promise<void>) {
    setBusy(true);
    setNotice("");
    await action();
    setBusy(false);
    setDoing("");
  }

  // Vibe mode has no Changes tab, so this panel commits, and follows runs and undo to know when to offer it.
  useEffect(() => {
    if (!vibe || !active) return;
    let timer: ReturnType<typeof setTimeout>;
    const changed = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setStale((n) => n + 1), 2000);
    };
    window.addEventListener(FILES_CHANGED, changed);
    return () => {
      clearTimeout(timer);
      window.removeEventListener(FILES_CHANGED, changed);
    };
  }, [vibe, active]);

  const commit = (event: FormEvent) => {
    event.preventDefault();
    void act(async () => {
      setDoing("commit");
      const response = await fetch(scoped(`/api/projects/${projectId}/changes`, scope), {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message }),
      }).catch(() => null);
      if (!response?.ok) return setNotice(await problem(response, "Could not save the changes"));
      setMessage("");
      // A commit ends what can be undone.
      window.dispatchEvent(new Event(FILES_CHANGED));
      await load();
      setNotice("Saved. Push to send it to GitHub.");
    });
  };

  // Loads each time the tab is opened.
  useEffect(() => {
    if (!active || !ready) return;
    let closed = false;
    void fetch(scoped(`/api/projects/${projectId}/github`, scope), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "status" }),
    })
      .then(async (response) => {
        if (closed) return;
        if (!response.ok) return setNotice(await problem(response, "Could not load the branch status"));
        setStatus(await response.json());
        setNotice("");
      })
      .catch(async () => setNotice(await problem(null, "")));
    return () => { closed = true; };
  }, [active, ready, projectId, scope, stale]);

  const update = () => act(async () => {
    // Ask again: the tree may have changed since the panel loaded.
    const latest = await send<Status>({ action: "status" });
    if (!latest) return;
    if (latest.dirty && !window.confirm("There are uncommitted changes. Update anyway?")) return;
    const result = await send<{ conflicts: boolean }>({ action: "update", confirmed: latest.dirty });
    if (!result) return;
    setNotice(result.conflicts
      ? `Updated, but your uncommitted changes conflict. ${vibe ? "Ask in the chat to resolve them." : "Resolve the markers in the files."}`
      : "Updated.");
    await load();
  });

  const push = () => act(async () => {
    if (!window.confirm("Push the committed changes to GitHub?")) return;
    setDoing("push");
    const result = await send<{ commit: string }>({ action: "push", confirmed: true });
    if (result) setNotice(`Pushed ${result.commit}.`);
  });

  const open = (event: FormEvent) => {
    event.preventDefault();
    void act(async () => {
      if (!window.confirm("Open a pull request on GitHub?")) return;
      setDoing("pr");
      const result = await send<{ pullRequest: string }>({ action: "pull-request", confirmed: true, title, body });
      if (result) await load();
    });
  };

  const startIssue = (event: FormEvent) => {
    event.preventDefault();
    void act(async () => {
      setDoing("start");
      const conversation = await send<{ id: string; title: string }>({ action: "start", number: Number(number), plan });
      if (!conversation) return;
      setNumber("");
      window.dispatchEvent(new CustomEvent(OPEN_CONVERSATION, { detail: conversation }));
    });
  };

  return (
    <div className="space-y-2">
      {!vibe && <h2 className="text-sm font-semibold">Work on an issue or pull request</h2>}
      <form onSubmit={startIssue} className={vibe ? "hidden" : "flex flex-wrap items-center gap-2"}>
        {issues && issues.length > 0 && (
          <select
            aria-label="Open issues and pull requests" value={issues.some((i) => String(i.number) === number) ? number : ""}
            onChange={(e) => setNumber(e.target.value)} className="bg-background w-full min-w-0 rounded-md border p-2 text-sm"
          >
            <option value="" disabled>Choose an open issue or pull request</option>
            {issues.map((issue) => (
              <option key={issue.number} value={issue.number}>
                #{issue.number} {issue.isPull ? "(PR) " : ""}{issue.title}
              </option>
            ))}
          </select>
        )}
        <input
          type="number" min={1} required aria-label="Issue or pull request number" placeholder="Issue or PR #"
          value={number} onChange={(e) => setNumber(e.target.value)} className="w-36 rounded-md border p-2"
        />
        <label className="flex items-center gap-1 text-sm">
          <input type="checkbox" checked={plan} onChange={(e) => setPlan(e.target.checked)} />
          Plan first
        </label>
        <Button type="submit" variant="outline" disabled={busy}>{doing === "start" ? "Starting…" : "Start task"}</Button>
      </form>
      {vibe && !ready && <p className="text-muted-foreground text-sm">Send a message first. Then you can publish what it changes.</p>}
      {!ready && notice && <p role="status" className="text-sm whitespace-pre-wrap">{notice}</p>}
      {ready && (
        <>
          <h2 className="pt-3 text-sm font-semibold">Publish your work</h2>
          <p className="text-muted-foreground text-sm">
            {vibe ? "Save your changes, push them, then create a pull request." : "Commit in the Changes tab, push, then create a pull request."}
          </p>
          {vibe && status?.dirty && (
            <form onSubmit={commit} className="flex flex-wrap items-center gap-2">
              <input
                aria-label="What changed" placeholder="What changed?" required
                value={message} onChange={(e) => setMessage(e.target.value)} className="min-w-48 grow rounded-md border p-2"
              />
              <Button type="submit" disabled={busy}>{doing === "commit" ? "Saving…" : "Save changes"}</Button>
            </form>
          )}
          <div className="flex gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={() => void act(load)}>Refresh</Button>
            <Button type="button" disabled={busy} onClick={() => void push()}>{doing === "push" ? "Pushing…" : "Push"}</Button>
          </div>
          {notice && <p role="status" className="text-sm whitespace-pre-wrap">{notice}</p>}
          {!status && !notice && <p className="text-muted-foreground text-sm">Loading branch status…</p>}
          {status && status.behind > 0 && (
            <p className="flex items-center gap-2 text-sm">
              {status.behind} {status.behind === 1 ? "commit" : "commits"} behind {status.baseBranch}.
              <Button type="button" variant="outline" disabled={busy} onClick={() => void update()}>Update</Button>
            </p>
          )}
          {status?.pullRequest && (
            <a className="text-sm underline" href={status.pullRequest} target="_blank" rel="noreferrer">
              View pull request
            </a>
          )}
          {status && !status.pullRequest && (
            <form onSubmit={open} className="flex flex-col gap-2">
              <input
                aria-label="Pull request title" placeholder="Pull request title" required maxLength={256}
                value={title} onChange={(e) => setTitle(e.target.value)} className="rounded-md border p-2"
              />
              <textarea
                aria-label="Pull request description" placeholder="Description (optional)" rows={3}
                value={body} onChange={(e) => setBody(e.target.value)} className="rounded-md border p-2"
              />
              <Button type="submit" disabled={busy} className="self-start">
                {doing === "pr" ? "Creating…" : "Create pull request"}
              </Button>
            </form>
          )}
        </>
      )}
    </div>
  );
}
