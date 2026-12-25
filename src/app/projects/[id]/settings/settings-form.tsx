"use client";

import { useEffect, useState, type ReactNode } from "react";

import { T } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";

/** Keeps Save in view, says when something is unsaved, and warns before it is lost. */
export function SettingsForm({ action, children }: { action: string; children: ReactNode }) {
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!dirty || saving) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, saving]);

  return (
    <form
      method="post" action={action} className="space-y-6"
      onChange={() => setDirty(true)} onSubmit={() => setSaving(true)}
      // A field in a closed section cannot show its error until the section is open.
      onInvalidCapture={(e) => (e.target as Element).closest("details")?.setAttribute("open", "")}
    >
      {children}
      <div data-savebar className="bg-background sticky bottom-0 z-10 flex items-center gap-3 border-t py-3">
        <Button type="submit" disabled={saving}>{saving ? <T k={"Saving…"} /> : <T k={"Save"} />}</Button>
        {dirty && !saving && <span role="status" className="text-muted-foreground text-sm"><T k="Unsaved changes" /></span>}
      </div>
    </form>
  );
}
