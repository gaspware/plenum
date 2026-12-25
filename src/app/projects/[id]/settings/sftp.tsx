"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";

import { field } from "@/components/page";
import { Button } from "@/components/ui/button";
import type { Preview, PublicTarget } from "@/lib/deploy/sftp";
import { problem } from "@/lib/ui/problem";

type Task = { id: string; title: string };
type Shown = Preview & { branch: string };

export function SftpDeploy({ projectId, tasks }: { projectId: string; tasks: Task[] }) {
  const [target, setTarget] = useState<PublicTarget | null>();
  const [editing, setEditing] = useState(false);
  const [auth, setAuth] = useState<"password" | "key">("password");
  const [task, setTask] = useState("");
  const [shown, setShown] = useState<Shown>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const url = `/api/projects/${projectId}/sftp`;

  const load = useCallback(async () => {
    const response = await fetch(url).catch(() => null);
    if (!response?.ok) return setError(await problem(response, "Could not load the SFTP settings"));
    const found = (await response.json()).target as PublicTarget | null;
    setTarget(found);
    if (found) setAuth(found.auth);
  }, [url]);

  useEffect(() => {
    void load();
  }, [load]);

  async function post<T>(body: object): Promise<T | null> {
    setBusy(true);
    setError("");
    setMessage("");
    const response = await fetch(task ? `${url}?conversation=${task}` : url, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    }).catch(() => null);
    const result = response?.ok ? ((await response.json()) as T) : null;
    if (!response?.ok) setError(await problem(response, "Request failed"));
    setBusy(false);
    return result;
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await post({ ...Object.fromEntries(new FormData(event.currentTarget)), action: "save" })) {
      setEditing(false);
      setShown(undefined);
      await load();
    }
  }

  async function confirmKey() {
    const found = await post<{ hostKey: string }>({ action: "key" });
    if (!found) return;
    const warning = target?.hostKey && target.hostKey !== found.hostKey ? "THE KEY HAS CHANGED. " : "";
    if (!window.confirm(`${warning}${target?.host} has the key ${found.hostKey}. Trust it only if it matches what your host publishes.`)) return;
    if (await post({ action: "trust", hostKey: found.hostKey })) await load();
  }

  const overwrites = shown?.files.filter((f) => f.overwrites).length ?? 0;

  async function deploy() {
    if (!shown || !target) return;
    if (!window.confirm(`Upload ${shown.files.length} files to ${target.host}:${target.remoteDir}, overwriting ${overwrites}?`)) return;
    const done = await post<{ count: number }>({ action: "deploy", confirmed: true, digest: shown.digest });
    if (done) {
      setShown(undefined);
      setMessage(`Uploaded ${done.count} files.`);
    }
  }

  const input = (name: keyof PublicTarget, label: string, placeholder = "", initial: string | number = "") => (
    <label className="block text-sm">
      {label}
      <input name={name} defaultValue={target?.[name] ?? initial} placeholder={placeholder} className={field} />
    </label>
  );

  return (
    <section id="sftp" className="scroll-mt-4 space-y-3 rounded-lg border p-4">
      <h2 className="font-semibold">Deploy by SFTP</h2>
      {target === undefined ? (
        !error && <p className="text-muted-foreground text-sm">Loading…</p>
      ) : !target || editing ? (
        <form onSubmit={save} className="space-y-2">
          {input("host", "Server", "ftp.example.com")}
          {input("port", "Port", "", 22)}
          {input("username", "User")}
          <label className="block text-sm">
            Log in with
            <select name="auth" value={auth} onChange={(e) => setAuth(e.target.value as typeof auth)} className={field}>
              <option value="password">Password</option>
              <option value="key">Private key</option>
            </select>
          </label>
          <label className="block text-sm">
            {auth === "key" ? "Private key" : "Password"}
            {target && " (leave empty to keep it)"}
            {auth === "key"
              ? <textarea name="secret" rows={4} autoComplete="off" spellCheck={false} className={field} />
              : <input name="secret" type="password" autoComplete="new-password" className={field} />}
          </label>
          {auth === "key" && (
            <label className="block text-sm">
              Key passphrase, if it has one
              <input name="passphrase" type="password" autoComplete="new-password" className={field} />
            </label>
          )}
          {input("folder", "Folder to upload", "dist, or . for the whole project", ".")}
          {input("remoteDir", "Remote folder", "public_html")}
          <label className="block text-sm">
            Leave out (one name or path per line)
            <textarea name="exclude" rows={2} defaultValue={target?.exclude} placeholder={"tests\nconfig.local.php"} className={field} />
          </label>
          <p className="text-muted-foreground text-xs">
            Hidden files (except .htaccess and .well-known) and node_modules are never uploaded.
          </p>
          <Button type="submit" disabled={busy}>Save</Button>
          {target && <Button type="button" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>}
        </form>
      ) : (
        <>
          <p className="text-sm break-all">
            <code>{target.folder}</code> to <code>{target.username}@{target.host}:{target.remoteDir}</code>
          </p>
          {tasks.length > 1 && (
            <label className="block text-sm">
              Files from
              <select value={task} onChange={(e) => { setTask(e.target.value); setShown(undefined); }} className={field}>
                <option value="">The first checkout</option>
                {tasks.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
              </select>
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            {target.hostKey && (
              <Button type="button" disabled={busy} onClick={async () => setShown((await post<Shown>({ action: "preview" })) ?? undefined)}>
                {busy ? "Working…" : "Review upload"}
              </Button>
            )}
            <Button type="button" variant={target.hostKey ? "ghost" : "default"} disabled={busy} onClick={confirmKey}>
              {target.hostKey ? "Check server key" : "Check and trust server key"}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setEditing(true)}>Edit</Button>
            <Button
              type="button" variant="ghost" disabled={busy}
              onClick={async () => window.confirm("Forget this server and its login?") && (await post({ action: "remove" })) && load()}
            >
              Remove
            </Button>
          </div>
          {shown && (
            <div className="space-y-2">
              <p className="text-sm">
                From branch <code>{shown.branch}</code>: {shown.files.length} files, {overwrites} overwrite a file on the server.
                Nothing is deleted.
              </p>
              <ul className="bg-muted max-h-80 overflow-auto rounded-md p-2 font-mono text-xs">
                {shown.files.map((f) => <li key={f.path} className="break-all">{f.overwrites ? "overwrite" : "new"} {f.path}</li>)}
              </ul>
              <Button type="button" disabled={busy} onClick={deploy}>{busy ? "Uploading…" : "Upload"}</Button>
            </div>
          )}
        </>
      )}
      {message && <p role="status" className="text-sm">{message}</p>}
      {error && <p role="alert" className="text-destructive text-sm">{error}</p>}
    </section>
  );
}
