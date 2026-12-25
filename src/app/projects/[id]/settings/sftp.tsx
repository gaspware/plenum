"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";

import { T, useT } from "@/lib/i18n/client";
import { field } from "@/components/page";
import { Button } from "@/components/ui/button";
import type { Preview, PublicTarget } from "@/lib/deploy/sftp";
import { problem } from "@/lib/ui/problem";

type Task = { id: string; title: string };
type Shown = Preview & { branch: string };

export function SftpDeploy({ projectId, tasks }: { projectId: string; tasks: Task[] }) {
  const tr = useT();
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
    if (!response?.ok) return setError(await problem(response, tr("Could not load the SFTP settings")));
    const found = (await response.json()).target as PublicTarget | null;
    setTarget(found);
    if (found) setAuth(found.auth);
  }, [url, tr]);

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
    if (!response?.ok) setError(await problem(response, tr("Request failed")));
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
    if (!window.confirm(tr("{warning}{host} has the key {hostKey}. Trust it only if it matches what your host publishes.", { warning: warning, host: target?.host, hostKey: found.hostKey }))) return;
    if (await post({ action: "trust", hostKey: found.hostKey })) await load();
  }

  const overwrites = shown?.files.filter((f) => f.overwrites).length ?? 0;

  async function deploy() {
    if (!shown || !target) return;
    if (!window.confirm(tr("Upload {length} files to {host}:{remoteDir}, overwriting {overwrites}?", { length: shown.files.length, host: target.host, remoteDir: target.remoteDir, overwrites: overwrites }))) return;
    const done = await post<{ count: number }>({ action: "deploy", confirmed: true, digest: shown.digest });
    if (done) {
      setShown(undefined);
      setMessage(tr("Uploaded {count} files.", { count: done.count }));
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
      <h2 className="font-semibold"><T k="Deploy by SFTP" /></h2>
      {target === undefined ? (
        !error && <p className="text-muted-foreground text-sm"><T k="Loading…" /></p>
      ) : !target || editing ? (
        <form onSubmit={save} className="space-y-2">
          {input("host", tr("Server"), "ftp.example.com")}
          {input("port", tr("Port"), "", 22)}
          {input("username", tr("User"))}
          <label className="block text-sm">
            <T k="Log in with" />
            <select name="auth" value={auth} onChange={(e) => setAuth(e.target.value as typeof auth)} className={field}>
              <option value="password">{tr("Password")}</option>
              <option value="key">{tr("Private key")}</option>
            </select>
          </label>
          <label className="block text-sm">
            {auth === "key" ? <T k={"Private key"} /> : <T k={"Password"} />}
            {target && <T k={" (leave empty to keep it)"} />}
            {auth === "key"
              ? <textarea name="secret" rows={4} autoComplete="off" spellCheck={false} className={field} />
              : <input name="secret" type="password" autoComplete="new-password" className={field} />}
          </label>
          {auth === "key" && (
            <label className="block text-sm">
              <T k="Key passphrase, if it has one" />
              <input name="passphrase" type="password" autoComplete="new-password" className={field} />
            </label>
          )}
          {input("folder", tr("Folder to upload"), tr("dist, or . for the whole project"), ".")}
          {input("remoteDir", tr("Remote folder"), "public_html")}
          <label className="block text-sm">
            <T k="Leave out (one name or path per line)" />
            <textarea name="exclude" rows={2} defaultValue={target?.exclude} placeholder={tr("tests\nconfig.local.php")} className={field} />
          </label>
          <p className="text-muted-foreground text-xs">
            <T k="Hidden files (except .htaccess and .well-known) and node_modules are never uploaded." />
          </p>
          <Button type="submit" disabled={busy}><T k="Save" /></Button>
          {target && <Button type="button" variant="ghost" onClick={() => setEditing(false)}><T k="Cancel" /></Button>}
        </form>
      ) : (
        <>
          <p className="text-sm break-all">
            <T k="<0>{folder}</0> to <1>{username}@{host}:{remoteDir}</1>" v={{ folder: target.folder, username: target.username, host: target.host, remoteDir: target.remoteDir }} c={[<code key="0" />, <code key="1" />]} />
          </p>
          {tasks.length > 1 && (
            <label className="block text-sm">
              <T k="Files from" />
              <select value={task} onChange={(e) => { setTask(e.target.value); setShown(undefined); }} className={field}>
                <option value="">{tr("The first checkout")}</option>
                {tasks.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
              </select>
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            {target.hostKey && (
              <Button type="button" disabled={busy} onClick={async () => setShown((await post<Shown>({ action: "preview" })) ?? undefined)}>
                {busy ? <T k={"Working…"} /> : <T k={"Review upload"} />}
              </Button>
            )}
            <Button type="button" variant={target.hostKey ? "ghost" : "default"} disabled={busy} onClick={confirmKey}>
              {target.hostKey ? <T k={"Check server key"} /> : <T k={"Check and trust server key"} />}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setEditing(true)}><T k="Edit" /></Button>
            <Button
              type="button" variant="ghost" disabled={busy}
              onClick={async () => window.confirm(tr("Forget this server and its login?")) && (await post({ action: "remove" })) && load()}
            >
              <T k="Remove" />
            </Button>
          </div>
          {shown && (
            <div className="space-y-2">
              <p className="text-sm">
                <T k="From branch <0>{branch}</0>: {length} files, {overwrites} overwrite a file on the server. Nothing is deleted." v={{ branch: shown.branch, length: shown.files.length, overwrites: overwrites }} c={[<code key="0" />]} />
              </p>
              <ul className="bg-muted max-h-80 overflow-auto rounded-md p-2 font-mono text-xs">
                {shown.files.map((f) => <li key={f.path} className="break-all">{f.overwrites ? <T k={"overwrite"} /> : <T k={"new"} />} {f.path}</li>)}
              </ul>
              <Button type="button" disabled={busy} onClick={deploy}>{busy ? <T k={"Uploading…"} /> : <T k={"Upload"} />}</Button>
            </div>
          )}
        </>
      )}
      {message && <p role="status" className="text-sm">{message}</p>}
      {error && <p role="alert" className="text-destructive text-sm">{tr(error)}</p>}
    </section>
  );
}
