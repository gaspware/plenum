"use client";

import { useEffect, useState } from "react";

import { Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";
import type { Repository } from "@/lib/github-app";

/** Searchable repository list. Cloning takes a while, so the chosen one says so. */
export function Repositories({ repositories }: { repositories: Repository[] }) {
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState<number>();
  // Coming back with the browser restores the page as it was left.
  useEffect(() => {
    const reset = () => setCreating(undefined);
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);
  const shown = repositories.filter((r) => r.fullName.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <div className="space-y-3">
      <input
        type="search" value={query} onChange={(e) => setQuery(e.target.value)}
        aria-label="Search repositories" placeholder="Search repositories" className={field}
      />
      {shown.length === 0 && <p className="text-muted-foreground text-sm">No repository matches.</p>}
      <ul className="space-y-3">
        {shown.map((repository) => (
          <li key={repository.id}>
            <Card>
              <form
                method="post" action="/api/projects" onSubmit={() => setCreating(repository.id)}
                className="flex flex-wrap items-end gap-3"
              >
                <span className="min-w-0 grow self-center font-medium break-all">{repository.fullName}</span>
                <input type="hidden" name="repositoryId" value={repository.id} />
                <label className="text-sm">
                  Base branch
                  <input name="baseBranch" defaultValue={repository.defaultBranch} required className={field} />
                </label>
                <Button type="submit" disabled={creating !== undefined}>
                  {creating === repository.id ? "Cloning…" : "Create"}
                </Button>
              </form>
            </Card>
          </li>
        ))}
      </ul>
    </div>
  );
}
