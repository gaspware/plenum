"use client";

/** Publishing a built package to npm or PyPI, after a look at it and a confirmation. */
import { useCallback, useEffect, useState } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { ASK_AI } from "@/lib/files/signals";
import { BUILD_REQUEST, REGISTRIES, registryFor, type Registry } from "@/lib/packages/rules";
import { problem } from "@/lib/ui/problem";
import { scoped } from "@/lib/ui/scope";

import type { Props } from "./hub";

const field = "bg-background w-full rounded-md border p-2 text-sm";

export function useBuiltFiles(url: string) {
  const [files, setFiles] = useState<string[]>([]);
  useEffect(() => {
    let closed = false;
    void fetch(url).then((r) => (r.ok ? r.json() : null)).then(
      (found) => !closed && found && setFiles(found.files.map((f: { path: string }) => f.path)),
      () => {},
    );
    return () => {
      closed = true;
    };
  }, [url]);
  return files;
}

export function Packages({ projectId, scope, files }: Props & { files: string[] }) {
  const tr = useT();
  const url = `/api/projects/${projectId}/packages`;
  const [saved, setSaved] = useState<Registry[]>([]);
  const [registry, setRegistry] = useState<Registry>("npm");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [published, setPublished] = useState("");

  const load = useCallback(async () => {
    const response = await fetch(url).catch(() => null);
    if (response?.ok) setSaved((await response.json()).registries);
  }, [url]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is set after the fetch
    void load();
  }, [load]);

  async function post<T>(payload: object): Promise<T | null> {
    setBusy(true);
    setNotice("");
    const response = await fetch(scoped(url, scope), {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
    }).catch(() => null);
    const result = response?.ok ? ((await response.json()) as T) : null;
    if (!response?.ok) setNotice(await problem(response, tr("Request failed")));
    setBusy(false);
    return result;
  }

  async function publish(path: string) {
    setPublished("");
    const found = await post<{ name: string; version: string; sha256: string; registry: Registry }>({ action: "inspect", path });
    if (!found) return;
    const where = REGISTRIES[found.registry];
    if (!window.confirm(tr("Publish {name} {version} to {where}? A published version cannot be replaced.", { name: found.name, version: found.version, where: where }))) return;
    const made = await post<{ url: string }>({ action: "publish", path, sha256: found.sha256, confirmed: true });
    if (made) setPublished(made.url);
  }

  const packages = files.filter((path) => registryFor(path));
  return (
    <section className="space-y-3 text-sm">
      <h3 className="text-base font-semibold"><T k="Packages" /></h3>
      <Button size="sm" variant="outline" onClick={() => window.dispatchEvent(new CustomEvent(ASK_AI, { detail: BUILD_REQUEST }))}>
        <T k="Ask the agents to build release files" />
      </Button>
      {packages.length === 0 && <p className="text-muted-foreground"><T k="No .tgz, .whl or .tar.gz in the build folders yet." /></p>}
      {packages.map((path) => (
        <div key={path} className="flex items-center justify-between gap-2">
          <span className="break-all">{path}</span>
          <Button size="sm" disabled={busy || !saved.includes(registryFor(path)!)} onClick={() => publish(path)}>
            <T k="Publish to {a0}" v={{ a0: REGISTRIES[registryFor(path)!] }} />
          </Button>
        </div>
      ))}
      <form
        className="space-y-2"
        onSubmit={async (event) => {
          event.preventDefault();
          if (await post({ action: "save", registry, token })) {
            setToken("");
            await load();
          }
        }}
      >
        <label className="block">
          <T k="Registry" />
          <select className={field} value={registry} onChange={(e) => setRegistry(e.target.value as Registry)}>
            {(Object.keys(REGISTRIES) as Registry[]).map((id) => (
              <option key={id} value={id}>{REGISTRIES[id]}{saved.includes(id) ? <T k={" (token saved)"} /> : ""}</option>
            ))}
          </select>
        </label>
        <label className="block">
          <T k="Publish token (stored encrypted; agents never see it)" />
          <input type="password" autoComplete="off" className={field} value={token} onChange={(e) => setToken(e.target.value)} />
        </label>
        <div className="flex gap-2">
          <Button type="submit" size="sm" disabled={busy || !token}><T k="Save token" /></Button>
          {saved.includes(registry) && (
            <Button
              type="button" size="sm" variant="outline" disabled={busy}
              onClick={async () => void ((await post({ action: "remove", registry })) && (await load()))}
            >
              <T k="Remove token" />
            </Button>
          )}
        </div>
      </form>
      {notice && <p role="status" className="text-destructive whitespace-pre-wrap">{notice}</p>}
      {published && <p role="status"><T k="Published: <0>{published}</0>" v={{ published: published }} c={[<a key="0" className="underline" href={published} target="_blank" rel="noreferrer" />]} /></p>}
    </section>
  );
}
