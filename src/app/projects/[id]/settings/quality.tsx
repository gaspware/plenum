"use client";

import { useState } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";
import { problem } from "@/lib/ui/problem";
import { CHECKS, type Check, type QualityChecks } from "@/lib/quality/rules";

export function Quality({ projectId, initial }: { projectId: string; initial: QualityChecks }) {
  const tr = useT();
  const [checks, setChecks] = useState(initial);
  const [message, setMessage] = useState("");

  async function save() {
    setMessage("");
    const response = await fetch(`/api/projects/${projectId}/quality`, {
      method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(checks),
    }).catch(() => null);
    setMessage(response?.ok ? tr("Saved.") : await problem(response, tr("Could not save")));
  }

  return (
    <Card id="quality" className="scroll-mt-4 space-y-3 text-sm">
      <h2 className="text-base font-semibold"><T k="Pull request checks" /></h2>
      <p className="text-muted-foreground">
        <T k="Run in the sandbox after Plenum pushes to a pull request, and written into its description." />
      </p>
      {(Object.keys(CHECKS) as Check[]).map((check) => (
        <label key={check} className="flex items-center gap-2">
          <input type="checkbox" checked={checks[check] === true} onChange={(e) => setChecks({ ...checks, [check]: e.target.checked })} />
          {CHECKS[check]}
        </label>
      ))}
      <label className="block">
        <T k="Page to measure" />
        <input className={field} value={checks.path ?? ""} placeholder="/" onChange={(e) => setChecks({ ...checks, path: e.target.value })} />
      </label>
      <Button onClick={save}><T k="Save" /></Button>
      {message && <p role="status">{message}</p>}
    </Card>
  );
}
