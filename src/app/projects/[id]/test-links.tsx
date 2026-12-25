"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { problem } from "@/lib/ui/problem";
import { scoped } from "@/lib/ui/scope";

type Link = { id: string; createdAt: string; expiresAt: string };
const input = "bg-background min-w-0 rounded-md border px-2 py-1 text-sm";
const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });

/** Links for someone without an account to try the running app. Shown to the owner only. */
export function TestLinks({ projectId, scope }: { projectId: string; scope: string }) {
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
    if (!response?.ok) setError(await problem(response, "Could not make the link"));
    else {
      setMade((await response.json()).url);
      setPassword("");
      await load();
    }
    setBusy(false);
  }

  async function revoke(id: string) {
    const response = await fetch(`${url}?link=${id}`, { method: "DELETE" }).catch(() => null);
    if (!response?.ok) return setError(await problem(response, "Could not revoke the link"));
    setMade("");
    await load();
  }

  if (!links) return null;
  return (
    <div className="text-sm">
      <Button type="button" size="sm" variant={open ? "secondary" : "ghost"} aria-expanded={open} onClick={() => setOpen(!open)}>
        Test links{links.length > 0 && ` (${links.length})`}
      </Button>
      {open && (
        <div className="bg-card mt-1 space-y-2 rounded-md border p-2">
          <p className="text-muted-foreground">
            Anyone with the link and password can use this app as it is now, including changes you have not reviewed.
          </p>
          <form onSubmit={create} className="flex flex-wrap items-center gap-2">
            <input required type="password" minLength={8} maxLength={200} autoComplete="new-password" aria-label="Password for the link"
              placeholder="Password (8+ characters)" className={input} value={password} onChange={(e) => setPassword(e.target.value)} />
            <select aria-label="How long it works" className={input} value={hours} onChange={(e) => setHours(e.target.value)}>
              <option value="1">1 hour</option>
              <option value="24">24 hours</option>
              <option value="72">3 days</option>
              <option value="168">7 days</option>
            </select>
            <Button type="submit" size="sm" disabled={busy}>Make link</Button>
          </form>
          {made && (
            <p role="status" className="space-y-1">
              <span className="block">Copy it now, it is not shown again:</span>
              <input readOnly aria-label="Test link" className={`${input} w-full font-mono`} value={made} onFocus={(e) => e.target.select()} />
            </p>
          )}
          {error && <p role="alert" className="text-destructive">{error}</p>}
          {links.map((link) => (
            <p key={link.id} className="flex items-center gap-2">
              <span className="grow">Works until {when.format(new Date(link.expiresAt))}</span>
              <Button type="button" size="sm" variant="outline" onClick={() => void revoke(link.id)}>Revoke</Button>
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
