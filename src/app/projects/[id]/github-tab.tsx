"use client";

import { useEffect, useState, type ComponentProps } from "react";

import { msg } from "@/lib/i18n";
import { useT } from "@/lib/i18n/client";
import { scoped } from "@/lib/ui/scope";
import { cn } from "@/lib/utils";

import { Alerts, ChecksAndBranches, Issues, Pulls } from "./hub";
import { useForgeName } from "./forge";
import { Publish } from "./publish";
import { Releases } from "./releases";

const SECTIONS = [msg("This task"), msg("Pull requests"), msg("Issues"), msg("Checks & branches"), msg("Releases"), msg("Security")] as const;

const POLL_MS = 60_000;

/** What on GitHub needs a look, for the mark on the tab; empty when nothing does. */
export function useGitHubAlert(projectId: string, scope: string) {
  const [alert, setAlert] = useState("");
  useEffect(() => {
    let closed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      // A hidden page asks nothing of GitHub.
      if (!document.hidden) {
        const response = await fetch(scoped(`/api/projects/${projectId}/hub?view=badge`, scope)).catch(() => null);
        const found = response?.ok ? await response.json().catch(() => null) : null;
        if (!closed && found) setAlert(found.alert);
      }
      if (!closed) timer = setTimeout(poll, POLL_MS);
    }
    timer = setTimeout(poll, 3_000);
    return () => {
      closed = true;
      clearTimeout(timer);
    };
  }, [projectId, scope]);
  return alert;
}

/** Vibe mode shows only publishing. */
export function GitHubTab(props: ComponentProps<typeof Publish>) {
  const tr = useT();
  const forge = useForgeName();
  const [section, setSection] = useState<(typeof SECTIONS)[number]>("This task");
  const { projectId, scope, active, vibe } = props;
  if (vibe) return <Publish {...props} />;
  return (
    <div className="space-y-3">
      <nav aria-label={tr("{forge} sections", { forge: forge })} className="flex gap-1 overflow-x-auto">
        {SECTIONS.filter((name) => name !== "Security" || forge === "GitHub").map((name) => (
          <button
            key={name} type="button" aria-current={section === name || undefined} onClick={() => setSection(name)}
            className={cn("aria-current:bg-secondary min-h-9 shrink-0 rounded-full border px-3 text-sm aria-current:font-medium")}
          >
            {tr(name)}
          </button>
        ))}
      </nav>
      <div className={section === "This task" ? undefined : "hidden"}>
        <Publish {...props} active={active && section === "This task"} />
      </div>
      {active && section !== "This task" && (
        <div className="mx-auto w-full max-w-3xl">
          {section === "Pull requests" && <Pulls projectId={projectId} scope={scope} />}
          {section === "Security" && <Alerts projectId={projectId} scope={scope} />}
          {section === "Issues" && <Issues projectId={projectId} scope={scope} />}
          {section === "Releases" && <Releases projectId={projectId} scope={scope} />}
          {section === "Checks & branches" && <ChecksAndBranches projectId={projectId} scope={scope} />}
        </div>
      )}
    </div>
  );
}
