"use client";

import { useT } from "@/lib/i18n/client";
import { useState, type FormEvent } from "react";

import { T } from "@/lib/i18n/client";
import { Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";

export function Invite() {
  const tr = useT();
  const [result, setResult] = useState<{ url?: string; existing?: string | null; unconfirmed?: boolean; error?: string }>({});
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = new FormData(event.currentTarget).get("email");
    const response = await fetch("/api/invites", { method: "POST", body: JSON.stringify({ email }) });
    setResult(response.ok ? await response.json() : { error: await response.text() });
  }
  return (
    <Card className="space-y-3 text-sm">
      <h2 className="text-base font-semibold"><T k="Invite by email" /></h2>
      <p className="text-muted-foreground"><T k="Makes a link that works once, for 7 days. Send it to the person yourself. For someone who has an account, it resets their password." /></p>
      <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
        <label className="min-w-48 grow"><T k="Email" /><input type="email" name="email" required className={field} /></label>
        <Button type="submit"><T k="Make link" /></Button>
      </form>
      {result.error && <p role="alert" className="text-destructive">{tr(result.error)}</p>}
      {result.url && (
        <p role="status">
          {result.existing && <><T k="This link sets a new password for {existing}." v={{ existing: result.existing }} />{" "}</>}
          {result.unconfirmed && <><T k="That account has not confirmed this email, so make sure it is the person you mean to send the link to." />{" "}</>}
          <code className="break-all">{result.url}</code>
        </p>
      )}
    </Card>
  );
}
