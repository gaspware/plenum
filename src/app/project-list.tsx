"use client";

import { Pin, PinOff, Settings } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";

export type ListedProject = {
  id: string; repository: string; workingBranch: string; baseBranch: string; pinned: boolean;
  running: boolean; needs?: string;
};

const REFRESH_MS = 10_000;

export function ProjectList({ projects }: { projects: ListedProject[] }) {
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
          type="search" aria-label="Filter projects" placeholder="Filter projects" value={filter}
          onChange={(e) => setFilter(e.target.value)} className={field}
        />
      )}
      {!shown.length && <p role="status" className="text-muted-foreground text-sm">No projects match.</p>}
      <ul className="space-y-3">
        {shown.map((project) => (
          <li key={project.id}>
            <Card className="flex items-center gap-1 sm:gap-2">
              <div className="min-w-0 grow">
                <a className="font-semibold wrap-anywhere hover:underline" href={`/projects/${project.id}`}>
                  {project.repository}
                </a>
                <p className="text-muted-foreground font-mono text-xs break-all">
                  {project.workingBranch} from {project.baseBranch}
                </p>
                {(project.running || project.needs) && (
                  <p className="mt-1 flex flex-wrap gap-x-3 text-xs">
                    {project.running && (
                      <span className="flex items-center gap-1.5">
                        <span aria-hidden className="size-2 animate-pulse rounded-full bg-green-500" />Running
                      </span>
                    )}
                    {project.needs && (
                      <span className="flex items-center gap-1.5">
                        <span aria-hidden className="size-2 rounded-full bg-amber-500" />Needs you: {project.needs}
                      </span>
                    )}
                  </p>
                )}
              </div>
              <form method="post" action={`/api/projects/${project.id}/pin`}>
                <input type="hidden" name="pinned" value={project.pinned ? "0" : "1"} />
                <Button
                  type="submit" size="sm" variant="ghost" title={project.pinned ? "Unpin" : "Pin to the top"}
                  aria-label={`${project.pinned ? "Unpin" : "Pin"} ${project.repository}`}
                >
                  {project.pinned ? <PinOff aria-hidden /> : <Pin aria-hidden />}
                </Button>
              </form>
              <Button asChild size="sm" variant="ghost">
                <a href={`/projects/${project.id}/settings`} title="Settings" aria-label={`Settings for ${project.repository}`}>
                  <Settings aria-hidden />
                </a>
              </Button>
              <Button asChild size="sm"><a href={`/projects/${project.id}`}>Open</a></Button>
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}
