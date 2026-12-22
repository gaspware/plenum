"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { problem } from "@/lib/ui/problem";

export function DeleteProject({ projectId, repository }: { projectId: string; repository: string }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  async function remove() {
    const question = `Delete the ${repository} project? Its sandbox, uncommitted and unpushed work, conversations ` +
      "and run data are removed. This cannot be undone.";
    if (!window.confirm(question)) return;
    setBusy(true);
    setError("");
    const response = await fetch(`/api/projects/${projectId}`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ confirmed: true }),
    }).catch(() => null);
    if (response?.ok) return router.push("/");
    setError(await problem(response, "Could not delete the project"));
    setBusy(false);
  }

  return (
    <section className="space-y-2">
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <Button type="button" variant="destructive" disabled={busy} onClick={() => void remove()}>Delete project</Button>
    </section>
  );
}
