import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";

import { msg } from "@/lib/i18n";
import { T } from "@/lib/i18n/client";
import { getT } from "@/lib/i18n/server";
import { AppHeader } from "@/components/app-header";
import { Card, field, Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { searchAll } from "@/lib/search";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: msg("Search") };

type Hit = { projectId: string; repository: string; viewOnly: boolean; conversationId?: string | null };

/** Where a hit is read: its task, in the workspace or in what a viewer sees. */
function href({ projectId, viewOnly, conversationId }: Hit, file?: string) {
  const query = new URLSearchParams({
    ...(conversationId ? { conversation: conversationId } : {}), ...(file ? { file } : {}),
  }).toString();
  return `/projects/${projectId}${viewOnly ? "/view" : ""}${query && `?${query}`}`;
}

export default async function SearchPage({ searchParams }: PageProps<"/search">) {
  const tr = await getT();
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const { q } = await searchParams;
  const query = typeof q === "string" ? q.trim().slice(0, 200) : "";
  const found = query.length >= 2 ? await searchAll(getDb(), user.id, query) : null;
  const none = found && !Object.values(found).some((hits) => hits.length);
  return (
    <>
      <AppHeader login={user.login} />
      <Page title={tr("Search")} intro={tr("Chats, plans, tasks and files in all your projects. Files are as the last run left them.")}>
        <form role="search" action="/search" className="flex items-end gap-2">
          <input
            type="search" name="q" defaultValue={query} key={query} autoFocus required minLength={2} maxLength={200}
            aria-label={tr("Search")} placeholder={tr("At least two characters")} className={field}
          />
          <Button type="submit"><T k="Search" /></Button>
        </form>
        {none && <p role="status" className="text-muted-foreground text-sm"><T k="No matches." /></p>}
        {found && (
          <>
            <Group title={tr("Chats")}>
              {found.chats.map((hit) => (
                <Row key={hit.id} href={href({ ...hit, conversationId: hit.id })} title={hit.title} project={hit.repository} text={hit.snippet} />
              ))}
            </Group>
            <Group title={tr("Plans")}>
              {found.plans.map((hit) => hit.conversationId ? (
                <Row key={hit.id} href={href(hit)} title={hit.title} project={hit.repository} text={hit.snippet} />
              ) : (
                // Its task was deleted, so the plan is read here.
                <li key={hit.id}>
                  <details>
                    <summary className="cursor-pointer font-medium wrap-anywhere">{hit.title} <Where>{hit.repository}</Where></summary>
                    <pre className="mt-2 text-xs whitespace-pre-wrap wrap-anywhere">{hit.content}</pre>
                  </details>
                </li>
              ))}
            </Group>
            <Group title={tr("Tasks")}>
              {found.tasks.map((hit) => (
                <Row key={hit.id} href={hit.conversationId ? href(hit) : "/board"} title={hit.snippet} project={hit.repository} />
              ))}
            </Group>
            <Group title={tr("Files")}>
              {found.files.map((hit) => (
                <Row
                  key={`${hit.projectId}:${hit.path}`} href={href(hit, hit.path)} project={hit.repository}
                  title={hit.line ? `${hit.path}:${hit.line}` : hit.path} text={hit.snippet}
                />
              ))}
            </Group>
          </>
        )}
      </Page>
    </>
  );
}

function Group({ title, children }: { title: string; children: ReactNode[] }) {
  if (!children.length) return null;
  return (
    <Card>
      <h2 className="font-semibold">{title}</h2>
      {/* Each group stops at twenty. */}
      <ul className="mt-3 space-y-3 text-sm">{children}</ul>
      {children.length >= 20 && <p className="text-muted-foreground mt-3 text-xs"><T k="Only the first 20 are shown." /></p>}
    </Card>
  );
}

const Where = ({ children }: { children: ReactNode }) => <span className="text-muted-foreground text-xs font-normal">{children}</span>;

function Row({ href, title, project, text }: { href: string; title: string; project: string; text?: string }) {
  return (
    <li>
      <Link className="font-medium underline wrap-anywhere" href={href}>{title}</Link> <Where>{project}</Where>
      {text && <p className="text-muted-foreground text-xs wrap-anywhere">{text}</p>}
    </li>
  );
}
