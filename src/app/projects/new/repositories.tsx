"use client";

import { useEffect, useState } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";
import type { Repository } from "@/lib/github-app";

import { KindPicker } from "./kind-picker";

/** Searchable repository list; the chosen repository opens into its branch form. */
export function Repositories(
  { repositories, forge, claude, chat }: { repositories: Repository[]; forge: string; claude: boolean; chat?: string },
) {
  const tr = useT();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<number | undefined>(
    repositories.length === 1 ? repositories[0].id : undefined,
  );
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = repositories.filter((r) => terms.every((term) => r.fullName.toLowerCase().includes(term)));
  const repository = repositories.find((r) => r.id === selected);
  if (repository) {
    return (
      <BranchForm
        key={repository.id} repository={repository} forge={forge} claude={claude} chat={chat}
        onBack={repositories.length > 1 ? () => setSelected(undefined) : undefined}
      />
    );
  }
  return (
    <div className="space-y-3">
      <input
        type="search" value={query} onChange={(e) => setQuery(e.target.value)}
        // Enter takes the first match.
        onKeyDown={(e) => e.key === "Enter" && shown[0] && setSelected(shown[0].id)}
        aria-label={tr("Search repositories")} placeholder={tr("Search repositories")} className={field}
      />
      {shown.length === 0 ? (
        <p className="text-muted-foreground text-sm"><T k="No repository matches." /></p>
      ) : (
        <ul className="bg-card max-h-[60vh] divide-y overflow-y-auto rounded-lg border">
          {shown.map((r) => {
            // GitLab's groups nest, so the name is what follows the last slash.
            const slash = r.fullName.lastIndexOf("/");
            const [owner, name] = [r.fullName.slice(0, slash), r.fullName.slice(slash + 1)];
            return (
              <li key={r.id}>
                <button
                  type="button" onClick={() => setSelected(r.id)}
                  className="hover:bg-accent focus-visible:bg-accent flex w-full items-center gap-3 px-4 py-3 text-left"
                >
                  <span className="min-w-0 grow break-all">
                    <span className="text-muted-foreground">{owner}/</span>
                    <span className="font-medium">{name}</span>
                  </span>
                  {r.private && <span className="text-muted-foreground rounded-full border px-2 text-xs"><T k="Private" /></span>}
                  {r.pushedAt && (
                    <span className="text-muted-foreground shrink-0 text-xs">
                      {/* The date as GitHub has it, so server and browser render the same text. */}
                      <time dateTime={r.pushedAt}>{r.pushedAt.slice(0, 10)}</time>
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function BranchForm(
  { repository, forge, claude, chat, onBack }:
    { repository: Repository; forge: string; claude: boolean; chat?: string; onBack?: () => void },
) {
  const tr = useT();
  const { id, fullName, defaultBranch } = repository;
  const [branches, setBranches] = useState<string[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Empty means a new branch.
  const [branch, setBranch] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let current = true;
    fetch(`/api/repositories/${id}/branches?forge=${forge}`)
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(response.statusText))))
      .then((data: { branches: string[] }) => current && setBranches(data.branches))
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, [id, forge, attempt]);

  // Coming back with the browser restores the page as it was left.
  useEffect(() => {
    const reset = () => setCreating(false);
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);

  const others = (branches ?? []).filter((name) => name !== defaultBranch);
  return (
    <Card>
      <form method="post" action="/api/projects" onSubmit={() => setCreating(true)} className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="min-w-0 text-base font-semibold break-all">{fullName}</h2>
          {onBack && (
            <Button type="button" variant="ghost" size="sm" onClick={onBack} disabled={creating}>
              <T k="Change repository" />
            </Button>
          )}
        </div>
        <input type="hidden" name="repositoryId" value={id} />
        <input type="hidden" name="forge" value={forge} />
        {chat && <input type="hidden" name="chat" value={chat} />}
        {failed && (
          <p role="alert" className="text-destructive text-sm">
            <T k="Could not load the branches. You can still create a new branch from {defaultBranch}." v={{ defaultBranch: defaultBranch }} />{" "}
            <button type="button" className="underline" onClick={() => { setFailed(false); setAttempt(attempt + 1); }}>
              <T k="Try again" />
            </button>
          </p>
        )}
        <label className="block text-sm">
          <T k="Branch" />
          <select name="branch" value={branch} onChange={(e) => setBranch(e.target.value)} className={field}>
            <option value="">{tr("+ Create a new branch")}</option>
            {others.length > 0 && (
              <optgroup label={tr("Continue on an existing branch")}>
                {others.map((name) => <option key={name}>{name}</option>)}
              </optgroup>
            )}
          </select>
          {!branches && !failed && <span role="status" className="text-muted-foreground"><T k="Loading branches…" /></span>}
        </label>
        {branch ? (
          <p className="text-muted-foreground text-sm"><T k="Pull requests go to {defaultBranch}." v={{ defaultBranch: defaultBranch }} /></p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm">
              <T k="New branch name" />
              <input
                name="newBranch" placeholder={tr("Automatic (plenum/…)")} autoComplete="off" autoCapitalize="none"
                spellCheck={false} className={field}
              />
            </label>
            <label className="block text-sm">
              <T k="Branch from" />
              {/* Remounted when the list arrives, so the default stays selected. */}
              <select key={branches ? "all" : "default"} name="from" defaultValue={defaultBranch} className={field}>
                {[defaultBranch, ...others].map((name) => <option key={name}>{name}</option>)}
              </select>
            </label>
          </div>
        )}
        {claude && <KindPicker />}
        <Button type="submit" disabled={creating}>{creating ? <T k={"Cloning…"} /> : <T k={"Create project"} />}</Button>
      </form>
    </Card>
  );
}
