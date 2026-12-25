"use client";

import { useEffect, useState, type FormEvent } from "react";

import { field } from "@/components/page";
import { Button } from "@/components/ui/button";
import { problem } from "@/lib/ui/problem";
import { scoped } from "@/lib/ui/scope";

/** The Android signing key, in the Outputs tab. Only the owner gets an answer, so others see nothing. */
export function useSigning(projectId: string, scope: string, active: boolean, done: () => void) {
  const url = scopedUrl(projectId, scope);
  const [key, setKey] = useState<{ enabled: boolean; alias: string | null }>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [again, setAgain] = useState(0);

  useEffect(() => {
    if (!active) return;
    void fetch(url).then(async (r) => r.ok && setKey(await r.json())).catch(() => {});
  }, [active, url, again]);

  async function send(what: string, init: RequestInit) {
    setBusy(what);
    setError("");
    const response = await fetch(url, init).catch(() => null);
    if (!response?.ok) setError(await problem(response, "Could not do that"));
    else done();
    setAgain((n) => n + 1);
    setBusy("");
  }
  const post = (what: string, body: object) =>
    send(what, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  return {
    enabled: key?.enabled ?? false, alias: key?.alias ?? null, busy, error, url,
    create: () => post("key", { action: "create" }),
    load: (body: object) => post("key", { action: "import", ...body }),
    sign: (path: string) => post(path, { action: "sign", path }),
    remove: () => send("key", { method: "DELETE" }),
  };
}

const scopedUrl = (projectId: string, scope: string) => scoped(`/api/projects/${projectId}/signing`, scope);

export function SigningKey({ signing }: { signing: ReturnType<typeof useSigning> }) {
  const { alias, busy, url } = signing;
  const [confirming, setConfirming] = useState(false);
  const link = (what: string) => `${url}${url.includes("?") ? "&" : "?"}download=${what}`;

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const file = form.get("keystore") as File;
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length > 100 * 1024) return;
    await signing.load({
      keystore: btoa(String.fromCharCode(...bytes)), alias: form.get("alias"),
      storePassword: form.get("storePassword"), keyPassword: form.get("keyPassword"),
    });
  }

  return (
    <section className="bg-card space-y-2 rounded-lg border p-3">
      <h3 className="font-medium">Android signing key</h3>
      {alias ? (
        <>
          <p className="text-muted-foreground">
            Key “{alias}”. Agents cannot read it. Keep a copy: without it you cannot update a published app.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <a className="underline" href={link("keystore")} download>Download key</a>
            <a className="underline" href={link("passwords")} download>Download passwords</a>
            <Button type="button" size="sm" variant="ghost" disabled={!!busy}
              onClick={() => (confirming ? (setConfirming(false), void signing.remove()) : setConfirming(true))}>
              {confirming ? "Really delete the key?" : "Delete"}
            </Button>
          </div>
        </>
      ) : (
        <>
          <Button type="button" size="sm" variant="outline" disabled={!!busy} onClick={() => void signing.create()}>
            {busy === "key" ? "Working…" : "Create a key"}
          </Button>
          <details>
            <summary className="cursor-pointer">Or use a key you have</summary>
            <form onSubmit={upload} className="mt-2 max-w-sm space-y-2">
              <label className="block">Keystore file (.jks or .p12)<input required type="file" name="keystore" className={field} /></label>
              <label className="block">Alias<input required name="alias" className={field} /></label>
              <label className="block">Store password<input required type="password" name="storePassword" autoComplete="off" className={field} /></label>
              <label className="block">Key password, if different<input type="password" name="keyPassword" autoComplete="off" className={field} /></label>
              <Button type="submit" size="sm" variant="outline" disabled={!!busy}>Add key</Button>
            </form>
          </details>
        </>
      )}
      {signing.error && <p role="alert" className="text-destructive">{signing.error}</p>}
    </section>
  );
}
