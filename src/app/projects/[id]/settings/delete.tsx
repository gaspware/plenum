"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { problem } from "@/lib/ui/problem";

export function DeleteProject({ projectId, repository }: { projectId: string; repository: string }) {
  const tr = useT();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  async function remove() {
    const question = tr("Delete the {repository} project? Its sandbox, uncommitted and unpushed work, conversations ", { repository: repository }) +
      tr("and run data are removed. This cannot be undone.");
    if (!window.confirm(question)) return;
    setBusy(true);
    setError("");
    const response = await fetch(`/api/projects/${projectId}`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ confirmed: true }),
    }).catch(() => null);
    if (response?.ok) return router.push("/");
    setError(await problem(response, tr("Could not delete the project")));
    setBusy(false);
  }

  return (
    <section className="space-y-2">
      {error && <p role="alert" className="text-destructive">{tr(error)}</p>}
      <Button type="button" variant="destructive" disabled={busy} onClick={() => void remove()}><T k="Delete project" /></Button>
    </section>
  );
}
