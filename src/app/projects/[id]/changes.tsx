"use client";

import { Fragment, useEffect, useState, type FormEvent } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import type { ReviewFinding } from "@/db/schema";
import { FILES_CHANGED } from "@/lib/files/signals";
import { anchorKey, anchors, diffPath, sideBySide, type Side } from "@/lib/ui/diff";
import { problem } from "@/lib/ui/problem";
import { useStored, writeStored } from "@/lib/ui/stored";
import { inRepo, scoped } from "@/lib/ui/scope";
import { PREFILL } from "@/lib/files/signals";

import { Finding, findingId, findingsAt, ReviewBar, useReview, type ReviewHandle } from "./review";
import { RepoPicker } from "./repo-picker";
import { SwipeReview } from "./swipe-review";
import { CORRECTION_EVENT } from "./rule-suggestion";

type Diff = { diff: string; truncated: boolean; hash: string };
type Comments = Map<string, ReviewFinding[]>;

const lineColor = (line: string) => {
  if (line.startsWith("diff --git")) return "font-semibold";
  if (line.startsWith("@@")) return "text-muted-foreground";
  if (line.startsWith("+") && !line.startsWith("+++")) return "text-green-700 dark:text-green-400";
  if (line.startsWith("-") && !line.startsWith("---")) return "text-destructive";
  return "";
};

function Cell({ side, color }: { side: Side; color: string }) {
  if (!side) return <td colSpan={2} className="bg-muted/50" />;
  return (
    <>
      <td className="text-muted-foreground w-10 px-1 text-right select-none">{side.line}</td>
      <td className={`px-1 break-all whitespace-pre-wrap ${side.changed ? `bg-foreground/5 ${color}` : ""}`}>{side.text}</td>
    </>
  );
}

function SplitDiff({ diff, comments, review }: { diff: string; comments: Comments; review: ReviewHandle }) {
  const rows = sideBySide(diff);
  // The file each row belongs to.
  const paths = rows.reduce<string[]>((all, row) => {
    all.push(("header" in row ? diffPath(row.header) : undefined) ?? all.at(-1) ?? "");
    return all;
  }, []);
  return (
    <table className="w-full min-w-[36rem] table-fixed border-collapse font-mono text-xs">
      <colgroup>
        <col className="w-10" /><col /><col className="w-10" /><col />
      </colgroup>
      <tbody>
        {rows.map((row, i) => {
          if ("header" in row) {
            return <tr key={i}><td colSpan={4} className={`break-all ${lineColor(row.header)}`}>{row.header}</td></tr>;
          }
          const found = row.right && comments.get(anchorKey(paths[i], row.right.line));
          return (
            <Fragment key={i}>
              <tr className="align-top [&>td:nth-child(2)]:border-r">
                <Cell side={row.left} color="text-destructive" />
                <Cell side={row.right} color="text-green-700 dark:text-green-400" />
              </tr>
              {found && (
                <tr><td colSpan={4}>{found.map((f) => <Finding key={f.id} finding={f} review={review} />)}</td></tr>
              )}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}

function UnifiedDiff({ diff, comments, review }: { diff: string; comments: Comments; review: ReviewHandle }) {
  const keys = anchors(diff);
  return (
    <pre className="text-xs">
      {diff.split("\n").map((line, i) => (
        <Fragment key={i}>
          <div className={lineColor(line)}>{line || " "}</div>
          {comments.get(keys[i] ?? "")?.map((f) => (
            // Stays in view when a long line makes the diff scroll sideways.
            <div key={f.id} className="sticky left-0 max-w-[min(36rem,75vw)]"><Finding finding={f} review={review} /></div>
          ))}
        </Fragment>
      ))}
    </pre>
  );
}

type Props = { projectId: string; scope: string; active: boolean; reviewable: boolean };

export function Changes(props: Props) {
  const [repo, setRepo] = useState("");
  return (
    <div className="space-y-2">
      <RepoPicker projectId={props.projectId} value={repo} onChange={setRepo} />
      {/* Reviews are about the main repository. */}
      <RepositoryChanges key={repo} {...props} repo={repo} reviewable={props.reviewable && !repo} />
    </div>
  );
}

function RepositoryChanges({ projectId, scope, active, reviewable, repo }: Props & { repo: string }) {
  const tr = useT();
  const split = useStored("plenum:diff-split", false);
  const [changes, setChanges] = useState<Diff>();
  const [message, setMessage] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [stale, setStale] = useState(0);
  const [swiping, setSwiping] = useState<string>();
  const url = inRepo(scoped(`/api/projects/${projectId}/changes`, scope), repo);
  const review = useReview(projectId, scope, active);

  // Comments whose line is in the diff sit under it; the rest are listed above.
  const comments = findingsAt(repo ? [] : review.state?.review?.findings ?? []);
  const shown = new Set(anchors(changes?.diff ?? ""));
  const inline = new Set([...comments].filter(([key]) => shown.has(key)).flatMap(([, found]) => found.map((f) => f.id)));

  const jump = (id: number) => {
    const target = document.getElementById(findingId(id));
    target?.scrollIntoView({ block: "center", behavior: "smooth" });
    target?.focus({ preventScroll: true });
  };

  async function request(init?: RequestInit) {
    const response = await fetch(url, init).catch(() => null);
    if (response?.ok) return response;
    setNotice(await problem(response, tr("Request failed")));
    return null;
  }

  async function load() {
    const response = await request();
    setChanges(response ? await response.json() : undefined);
  }

  async function act(action: () => Promise<void>) {
    setBusy(true);
    setNotice("");
    await action();
    setBusy(false);
  }

  // Loads each time the tab is opened.
  useEffect(() => {
    if (!active) return;
    let closed = false;
    void fetch(url)
      .then(async (response) => {
        if (closed) return;
        if (!response.ok) return setNotice(await problem(response, tr("Could not load the changes")));
        const diff = (await response.json()) as Diff;
        setNotice("");
        setChanges(diff);
      })
      .catch(async () => setNotice(await problem(null, "")));
    return () => { closed = true; };
  }, [active, url, stale, tr]);

  // An open tab follows runs, undo and saves.
  useEffect(() => {
    const reload = () => setStale((n) => n + 1);
    window.addEventListener(FILES_CHANGED, reload);
    return () => window.removeEventListener(FILES_CHANGED, reload);
  }, []);

  const discard = () => act(async () => {
    if (!window.confirm(tr("Discard all uncommitted changes? This cannot be undone."))) return;
    if (!(await request({ method: "DELETE" }))) return;
    window.dispatchEvent(new Event(CORRECTION_EVENT));
    window.dispatchEvent(new Event(FILES_CHANGED));
    await load();
    await review.reload();
  });

  const commit = (event: FormEvent) => {
    event.preventDefault();
    void act(async () => {
      setCommitting(true);
      const response = await request({
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message }),
      });
      setCommitting(false);
      if (!response) return;
      setNotice(tr("Committed {commit}. Push it from the GitHub tab.", { commit: (await response.json()).commit }));
      setMessage("");
      // A commit ends what can be undone.
      window.dispatchEvent(new Event(FILES_CHANGED));
      await load();
      await review.reload();
    });
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void act(load)}><T k="Refresh" /></Button>
        <Button
          type="button" variant="outline" size="sm" aria-pressed={split}
          onClick={() => writeStored("plenum:diff-split", !split)}
        >
          {split ? <T k={"Unified view"} /> : <T k={"Side-by-side view"} />}
        </Button>
        {changes?.diff && (
          <Button type="button" variant="outline" size="sm" className="lg:hidden" onClick={() => setSwiping(changes.diff)}>
            <T k="Swipe review" />
          </Button>
        )}
      </div>
      {notice && <p role="status" className="text-sm whitespace-pre-wrap">{notice}</p>}
      {!changes && !notice && <p className="text-muted-foreground text-sm"><T k="Loading changes…" /></p>}
      {changes && !changes.diff && <p className="text-muted-foreground text-sm"><T k="No uncommitted changes. Edits by you or the agents show up here." /></p>}
      {/* The diff as it was when opened, so that a running agent does not shuffle the files under a finger. */}
      {swiping && (
        <SwipeReview
          diff={swiping} onClose={() => setSwiping(undefined)}
          onAsk={reviewable ? (text) => {
            setSwiping(undefined);
            window.dispatchEvent(new CustomEvent(PREFILL, { detail: text }));
          } : undefined}
        />
      )}
      {changes?.diff && (
        <>
          {reviewable && <ReviewBar review={review} hash={changes.hash} inline={inline} onJump={jump} />}
          <div className="overflow-x-auto rounded-md border p-2">
            {split ? (
              <SplitDiff diff={changes.diff} comments={comments} review={review} />
            ) : (
              <UnifiedDiff diff={changes.diff} comments={comments} review={review} />
            )}
          </div>
          {changes.truncated && <p className="text-sm italic"><T k="The diff is too large to show in full." /></p>}
          <form onSubmit={commit} className="flex flex-wrap items-end gap-2">
            <textarea
              aria-label={tr("Commit message")} placeholder={tr("Commit message")} required rows={2}
              value={message} onChange={(e) => setMessage(e.target.value)} className="min-w-48 grow rounded-md border p-2"
            />
            <Button type="submit" disabled={busy}>{committing ? <T k={"Committing…"} /> : <T k={"Commit"} />}</Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => void discard()}><T k="Discard" /></Button>
          </form>
        </>
      )}
    </div>
  );
}
