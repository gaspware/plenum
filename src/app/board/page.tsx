import Link from "next/link";
import { msg } from "@/lib/i18n";
import { redirect } from "next/navigation";

import { T } from "@/lib/i18n/client";
import { getT } from "@/lib/i18n/server";
import { AppHeader } from "@/components/app-header";
import { LocalTime } from "@/components/local-time";
import { Alert, Card, field, homeTabs, Page, Tabs } from "@/components/page";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { getBoard, MAX_TASK } from "@/lib/board";
import { listInbox } from "@/lib/inbox";
import { listProjects } from "@/lib/projects/create";
import { STATUS_LABELS } from "@/lib/schedules/rules";

import { Refresh } from "../backups/refresh";
import { StartLater } from "./start-later";

export const dynamic = "force-dynamic";
export const generateMetadata = async () => ({ title: (await getT())(msg("Task board")) });

function Action({ action, id, label, children }: { action: string; id?: string; label?: string; children: React.ReactNode }) {
  return (
    <form method="post" action="/api/board">
      {id && <input type="hidden" name="id" value={id} />}
      <Button type="submit" name="action" value={action} variant="outline" size="sm" aria-label={label}>{children}</Button>
    </form>
  );
}

export default async function TaskBoard({ searchParams }: PageProps<"/board">) {
  const tr = await getT();
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const { error } = await searchParams;
  const db = getDb();
  const [board, projects, inbox] = await Promise.all([
    getBoard(db, user.id), listProjects(db, user.id), listInbox(db, user.id),
  ]);
  const usable = projects.filter((p) => p.kind !== "terminal");
  const busy = board.started.some((t) => t.status === "running");
  return (
    <>
      <AppHeader current="/" login={user.login} />
      <Page title={tr("Task board")} intro={tr("Queue up work. Plenum takes the tasks from the top, each on its own branch, within your budgets.")}>
        <Tabs label={tr("Your work")} current="/board" links={homeTabs(tr, inbox.length)} />
        {typeof error === "string" && <Alert>{tr(error)}</Alert>}
        {board.reason && <Alert><T k="The queue is paused. {reason}" v={{ reason: board.reason }} /></Alert>}
        {busy && <Refresh />}
        <Card className="space-y-3">
          <p role="status" className="text-sm">
            {!board.running ? <T k={"The queue is off."} /> : board.startsAt && board.startsAt > new Date()
              ? <><T k="Starts <0/>." c={[<LocalTime key="0" iso={board.startsAt.toISOString()} />]} /></> : <T k={"Plenum is working through the queue."} />}
          </p>
          <div className="flex flex-wrap items-end gap-3">
            {board.running ? <Action action="pause"><T k="Pause" /></Action> : <Action action="start"><T k="Start now" /></Action>}
            <StartLater />
          </div>
        </Card>
        <section className="space-y-3">
          <h2 className="font-semibold"><T k="Queue" /></h2>
          {board.queued.length === 0 && <p className="text-muted-foreground text-sm"><T k="No tasks are queued." /></p>}
          <ol className="space-y-3">
            {board.queued.map((task, i) => (
              <li key={task.id}>
                <Card className="space-y-2 text-sm">
                  <p className="text-muted-foreground wrap-anywhere">
                    {i + 1}. {task.repository}{task.openPullRequest && <T k={" · opens a pull request"} />}
                  </p>
                  <p className="wrap-anywhere whitespace-pre-wrap">{task.prompt}</p>
                  <div className="flex gap-2">
                    {i > 0 && <Action action="up" id={task.id} label={tr("Move up")}>↑</Action>}
                    {i < board.queued.length - 1 && <Action action="down" id={task.id} label={tr("Move down")}>↓</Action>}
                    <Action action="remove" id={task.id}><T k="Remove" /></Action>
                  </div>
                </Card>
              </li>
            ))}
          </ol>
        </section>
        {usable.length > 0 ? (
          <Card>
            <form method="post" action="/api/board" className="space-y-3">
              <input type="hidden" name="action" value="add" />
              <label className="block text-sm">
                <T k="Project" />
                <select name="projectId" className={field}>
                  {usable.map((p) => <option key={p.id} value={p.id}>{p.repository}</option>)}
                </select>
              </label>
              <label className="block text-sm">
                <T k="Task" />
                <textarea name="prompt" required rows={3} maxLength={MAX_TASK} className={field} />
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="openPullRequest" />
                <T k="Push the branch and open a pull request when done" />
              </label>
              <Button type="submit"><T k="Add to queue" /></Button>
            </form>
          </Card>
        ) : (
          <Card className="text-sm"><T k="<0>Create a project</0> to queue tasks." c={[<Link key="0" className="underline" href="/projects/new" />]} /></Card>
        )}
        {board.started.length > 0 && (
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-semibold"><T k="Started" /></h2>
              <Action action="clear"><T k="Clear finished" /></Action>
            </div>
            <ul className="space-y-3">
              {board.started.map((task) => (
                <li key={task.id}>
                  <Card className="space-y-1 text-sm">
                    <p className="text-muted-foreground wrap-anywhere">{task.repository} · {STATUS_LABELS[task.status]}</p>
                    <p className="line-clamp-3 wrap-anywhere">{task.prompt}</p>
                    {task.reason && <p>{task.reason}</p>}
                    <p className="flex gap-3">
                      {task.conversationId && (
                        <Link className="underline" href={`/projects/${task.projectId}?conversation=${task.conversationId}`}><T k="Open" /></Link>
                      )}
                      {task.pullRequest && <a className="underline" href={task.pullRequest}><T k="Pull request" /></a>}
                    </p>
                  </Card>
                </li>
              ))}
            </ul>
          </section>
        )}
      </Page>
    </>
  );
}
