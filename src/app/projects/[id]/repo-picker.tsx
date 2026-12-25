"use client";

import { useEffect, useState } from "react";
import { useT } from "@/lib/i18n/client";

type Repository = { id: string; repository: string; dir: string };

/** Which repository a panel works on. Renders nothing for a project with one. */
export function RepoPicker({ projectId, value, onChange }: { projectId: string; value: string; onChange: (dir: string) => void }) {
  const tr = useT();
  const [repositories, setRepositories] = useState<Repository[]>([]);
  useEffect(() => {
    void fetch(`/api/projects/${projectId}/repositories`)
      .then(async (response) => response.ok && setRepositories((await response.json()).repositories))
      .catch(() => {});
  }, [projectId]);
  if (!repositories.length) return null;
  return (
    <select
      aria-label={tr("Repository")} value={value} onChange={(e) => onChange(e.target.value)}
      className="bg-background max-w-full rounded-md border p-2 text-sm"
    >
      <option value="">{tr("Main repository")}</option>
      {repositories.map((r) => <option key={r.id} value={r.dir}>{r.repository}</option>)}
    </select>
  );
}
