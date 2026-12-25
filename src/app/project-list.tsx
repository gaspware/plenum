"use client";

import { Pin, PinOff, Settings } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";

export type ListedProject = {
  id: string; repository: string; workingBranch: string; baseBranch: string; pinned: boolean;
  running: boolean; needs?: string;
};

const REFRESH_MS = 10_000;

export function ProjectList({ projects }: { projects: ListedProject[] }) {
  const tr = useT();
  const router = useRouter();
  const [filter, setFilter] = useState("");
  const wanted = filter.trim().toLowerCase();
  const shown = projects.filter((p) => `${p.repository} ${p.workingBranch}`.toLowerCase().includes(wanted));

  useEffect(() => {
    const timer = setInterval(() => document.hidden || router.refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [router]);

  return (
    <>
      {projects.length > 3 && (
        <input
          type="search" aria-label={tr("Filter projects")} placeholder={tr("Filter projects")} value={filter}
          onChange={(e) => setFilter(e.target.value)} className={field}
        />
      )}
      {!shown.length && <p role="status" className="text-muted-foreground text-sm"><T k="No projects match." /></p>}
      <ul className="grid gap-3 sm:grid-cols-2">
        {shown.map((project) => (
          <li key={project.id}>
            {/* The name's link covers the whole card; the buttons sit above it. */}
            <Card className="hover:border-primary/50 relative flex h-full flex-col gap-3 transition-all hover:shadow-md">
              <div className="flex items-start gap-3">
                <span aria-hidden className="bg-primary/10 text-primary grid size-10 shrink-0 place-items-center rounded-lg text-sm font-semibold uppercase">
                  {project.repository.split("/").at(-1)!.slice(0, 2)}
                </span>
                <div className="min-w-0 grow">
                  <a className="font-semibold wrap-anywhere after:absolute after:inset-0 after:rounded-xl" href={`/projects/${project.id}`}>
                    {project.repository}
                  </a>
                  <p className="text-muted-foreground font-mono text-xs wrap-anywhere">
                    <T k="{workingBranch} from {baseBranch}" v={{ workingBranch: project.workingBranch, baseBranch: project.baseBranch }} />
                  </p>
                </div>
                <div className="-mt-1 -mr-2 flex shrink-0">
                <form method="post" action={`/api/projects/${project.id}/pin`} className="relative">
                  <input type="hidden" name="pinned" value={project.pinned ? "0" : "1"} />
                  <Button
                    type="submit" size="sm" variant="ghost" title={project.pinned ? tr("Unpin") : tr("Pin to the top")}
                    aria-label={`${project.pinned ? tr("Unpin") : tr("Pin")} ${project.repository}`}
                    className={project.pinned ? "text-primary" : "text-muted-foreground"}
                  >
                    {project.pinned ? <PinOff aria-hidden /> : <Pin aria-hidden />}
                  </Button>
                </form>
                <Button asChild size="sm" variant="ghost" className="text-muted-foreground relative">
                  <a href={`/projects/${project.id}/settings`} title={tr("Settings")} aria-label={tr("Settings for {repository}", { repository: project.repository })}>
                    <Settings aria-hidden />
                  </a>
                </Button>
                </div>
              </div>
              {(project.running || project.needs) && (
                <p className="mt-auto flex flex-wrap gap-2 text-xs">
                  {project.running && (
                    <span className="bg-muted flex items-center gap-1.5 rounded-full px-2 py-0.5">
                      <span aria-hidden className="size-2 animate-pulse rounded-full bg-green-500" /><T k="Running" />
                    </span>
                  )}
                  {project.needs && (
                    <span className="flex items-center gap-1.5 rounded-full bg-amber-500/15 px-2 py-0.5">
                      <span aria-hidden className="size-2 rounded-full bg-amber-500" /><T k="Needs you: {needs}" v={{ needs: project.needs }} />
                    </span>
                  )}
                </p>
              )}
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}
