"use client";

import { useState, type ReactNode } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";

/** Switches between picking a repository and creating one. Both stay mounted, so nothing typed is lost. */
export function Source({ existing, create }: { existing: ReactNode; create: ReactNode }) {
  const tr = useT();
  const [creating, setCreating] = useState(false);
  return (
    <div className="space-y-4">
      <div role="group" aria-label={tr("Repository")} className="bg-muted inline-flex max-w-full gap-1 rounded-lg p-1">
        {[false, true].map((value) => (
          <Button
            key={String(value)} type="button" size="sm" aria-pressed={creating === value}
            variant={creating === value ? "default" : "ghost"} onClick={() => setCreating(value)}
          >
            {value ? <T k={"New repository"} /> : <T k={"Existing repository"} />}
          </Button>
        ))}
      </div>
      <div hidden={creating} className="space-y-6">{existing}</div>
      <div hidden={!creating}>{create}</div>
    </div>
  );
}
