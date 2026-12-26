"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { problem } from "@/lib/ui/problem";
import { scoped } from "@/lib/ui/scope";

type Link = { id: string; createdAt: string; expiresAt: string };
const input = "bg-background min-w-0 rounded-md border px-2 py-1 text-sm";
const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });

/** Links for someone without an account to try the running app. Shown to the owner only. */
export function TestLinks({ projectId, scope }: { projectId: string; scope: string }) {
  const tr = useT();
  const url = `/api/projects/${projectId}/test-links`;
  const [links, setLinks] = useState<Link[]>();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [hours, setHours] = useState("24");
  const [made, setMade] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const response = await fetch(url).catch(() => null);
    if (response?.ok) setLinks((await response.json()).links);
  }, [url]);
  useEffect(() => {
    const first = setTimeout(load, 0);
    return () => clearTimeout(first);
  }, [load]);

  async function create(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMade("");
    const response = await fetch(scoped(url, scope), {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ password, hours: Number(hours) }),
    }).catch(() => null);
    if (!response?.ok) setError(await problem(response, tr("Could not make the link")));
    else {
      setMade((await response.json()).url);
      setPassword("");
      await load();
    }
    setBusy(false);
  }

  async function revoke(id: string) {
    const response = await fetch(`${url}?link=${id}`, { method: "DELETE" }).catch(() => null);
    if (!response?.ok) return setError(await problem(response, tr("Could not revoke the link")));
    setMade("");
    await load();
  }

  if (!links) return null;
  return (
    <div className="text-sm">
      <Button type="button" size="sm" variant={open ? "secondary" : "ghost"} aria-expanded={open} onClick={() => setOpen(!open)}>
        <T k="Test links{a0}" v={{ a0: links.length > 0 && ` (${links.length})` }} />
      </Button>
      {open && (
        <div className="bg-card mt-1 space-y-2 rounded-md border p-2">
          <p className="text-muted-foreground">
            <T k="Anyone with the link and password can use this app as it is now, including changes you have not reviewed." />
          </p>
          <form onSubmit={create} className="flex flex-wrap items-center gap-2">
            <input required type="password" minLength={8} maxLength={200} autoComplete="new-password" aria-label={tr("Password for the link")}
              placeholder={tr("Password (8+ characters)")} className={input} value={password} onChange={(e) => setPassword(e.target.value)} />
            <select aria-label={tr("How long it works")} className={input} value={hours} onChange={(e) => setHours(e.target.value)}>
              <option value="1">{tr("1 hour")}</option>
              <option value="24">{tr("24 hours")}</option>
              <option value="72">{tr("3 days")}</option>
              <option value="168">{tr("7 days")}</option>
            </select>
            <Button type="submit" size="sm" disabled={busy}><T k="Make link" /></Button>
          </form>
          {made && (
            <p role="status" className="space-y-1">
              <span className="block"><T k="Copy it now, it is not shown again:" /></span>
              <input readOnly aria-label={tr("Test link")} className={`${input} w-full font-mono`} value={made} onFocus={(e) => e.target.select()} />
            </p>
          )}
          {error && <p role="alert" className="text-destructive">{tr(error)}</p>}
          {links.map((link) => (
            <p key={link.id} className="flex items-center gap-2">
              <span className="grow"><T k="Works until {a0}" v={{ a0: when.format(new Date(link.expiresAt)) }} /></span>
              <Button type="button" size="sm" variant="outline" onClick={() => void revoke(link.id)}><T k="Revoke" /></Button>
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
