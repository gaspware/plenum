"use client";

/** A short explanation of how the project works, written by a model. */
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { T, useT } from "@/lib/i18n/client";
import { problem } from "@/lib/ui/problem";

import { MessageText } from "./message";

type Guide = { content: string; auto: boolean; writtenAt: string | null; changes: number };

export function GuidePanel({ projectId, owner }: { projectId: string; owner: boolean }) {
  const tr = useT();
  const [guide, setGuide] = useState<Guide>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const url = `/api/projects/${projectId}/guide`;
  useEffect(() => {
    void fetch(url).then((r) => (r.ok ? (r.json() as Promise<Guide>) : undefined)).catch(() => undefined)
      .then((found) => found && setGuide(found));
  }, [url]);

  async function send(init: RequestInit) {
    setError("");
    setBusy(true);
    const response = await fetch(url, init).catch(() => null);
    if (response?.ok) setGuide((await response.json()) as Guide);
    else setError(await problem(response, tr("Could not write the guide")));
    setBusy(false);
  }

  if (!guide) return <p className="text-muted-foreground text-sm"><T k="Loading the guide…" /></p>;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void send({ method: "POST" })}>
          {busy ? <T k="Writing…" /> : guide.writtenAt ? <T k="Write again" /> : <T k="Write the guide" />}
        </Button>
        {owner && (
          <label className="flex items-center gap-2">
            <input
              type="checkbox" checked={guide.auto} disabled={busy}
              onChange={(e) => void send({
                method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ auto: e.target.checked }),
              })}
            />
            <T k="Keep it up to date (at most once a day)" />
          </label>
        )}
      </div>
      {error && <p role="alert" className="text-destructive text-sm">{tr(error)}</p>}
      {guide.writtenAt ? (
        <>
          <p className="text-muted-foreground text-sm">
            <T k="Written {date}." v={{ date: new Date(guide.writtenAt).toLocaleDateString() }} />{" "}
            {guide.changes > 0 && <T k="Tasks that changed files since: {changes}." v={{ changes: guide.changes }} />}
          </p>
          <MessageText text={guide.content} />
        </>
      ) : (
        <p className="text-muted-foreground text-sm"><T k="A short explanation of how this project works. Writing it uses the Scout model." /></p>
      )}
    </div>
  );
}
