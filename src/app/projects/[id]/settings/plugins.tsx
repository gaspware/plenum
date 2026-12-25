"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { MANIFEST_FILE, MAX_MANIFEST, type Manifest, type Plugin } from "@/lib/plugins/rules";
import { problem } from "@/lib/ui/problem";

const field = "mt-1 block w-full rounded-md border bg-background p-2 text-sm";

type Preview = { manifest: Manifest; content: string; source: string | null };

export function Plugins({ projectId, initial }: { projectId: string; initial: Plugin[] }) {
  const [plugins, setPlugins] = useState(initial);
  const [address, setAddress] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function send(method: "POST" | "PATCH" | "DELETE", body: object) {
    setBusy(true);
    setError(null);
    const response = await fetch(`/api/projects/${projectId}/plugins`, {
      method, headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    }).catch(() => null);
    setBusy(false);
    if (!response?.ok) {
      setError(await problem(response, "That did not work"));
      return null;
    }
    return response.json();
  }

  const look = async (body: { source: string } | { content: string }) =>
    setPreview(await send("POST", { preview: true, ...body }));

  async function install() {
    const list = await send("POST", { content: preview!.content, source: preview!.source });
    if (!list) return;
    setPlugins(list);
    setPreview(null);
    setAddress("");
  }

  const change = async (method: "PATCH" | "DELETE", body: object) => {
    const list = await send(method, body);
    if (list) setPlugins(list);
  };

  const installed = preview && plugins.find((p) => p.manifest.name === preview.manifest.name);

  return (
    <section id="plugins" className="bg-card scroll-mt-4 space-y-3 rounded-xl border p-4 text-sm shadow-xs">
      <h2 className="font-semibold">Plugins</h2>
      <p className="text-muted-foreground">
        Add tools, skills, agents and buttons to this project. A plugin&apos;s commands run only in the sandbox.
      </p>
      {plugins.map(({ id, source, enabled, manifest }) => (
        <div key={id} className="space-y-2 rounded-md border p-3">
          <div className="flex flex-wrap items-center gap-2">
            <label className="mr-auto flex items-center gap-2 font-medium">
              <input type="checkbox" checked={enabled} disabled={busy} onChange={() => change("PATCH", { id, enabled: !enabled })} />
              {manifest.name} {manifest.version}
            </label>
            {source && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => look({ source })}>Update</Button>}
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => change("DELETE", { id })}>Remove</Button>
          </div>
          <p className="text-muted-foreground break-words">{manifest.description}{source && ` From ${source}`}</p>
          <details><summary className="cursor-pointer">What it can do</summary><Contents manifest={manifest} /></details>
        </div>
      ))}
      {preview ? (
        <div className="space-y-2 rounded-md border p-3">
          <p className="font-medium">
            {preview.manifest.name} {preview.manifest.version}
            {installed && ` replaces version ${installed.manifest.version}`}
          </p>
          <p className="text-muted-foreground break-words">{preview.manifest.description}</p>
          <p>
            Its commands can read and change the files in the sandbox and use the network the sandbox can reach.
            They are not given your model keys, project variables or code host token. Read them before installing.
          </p>
          <Contents manifest={preview.manifest} />
          <div className="flex gap-2">
            <Button type="button" disabled={busy} onClick={install}>{installed ? "Update" : "Install"}</Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setPreview(null)}>Cancel</Button>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <label className="block">
            Repository or file address
            <input className={field} value={address} onChange={(e) => setAddress(e.target.value)} placeholder="https://github.com/owner/plugin" />
          </label>
          <Button type="button" variant="outline" disabled={busy || !address.trim()} onClick={() => look({ source: address })}>Show plugin</Button>
          <label className="block">
            Or upload {MANIFEST_FILE}
            <input
              type="file" accept=".json,application/json" className={field} disabled={busy}
              onChange={async (e) => {
                const input = e.currentTarget;
                const file = input.files?.[0];
                if (!file) return;
                if (file.size > MAX_MANIFEST) setError("The description file is too large.");
                else await look({ content: await file.text() });
                input.value = "";
              }}
            />
          </label>
        </div>
      )}
      {error && <p role="alert" className="text-destructive">{error}</p>}
    </section>
  );
}

const Code = ({ children }: { children: string }) => (
  <pre className="bg-muted mt-1 max-h-40 overflow-auto rounded-md p-2 text-xs whitespace-pre-wrap break-words">{children}</pre>
);

/** Everything a plugin holds, in full: this is what the owner agrees to. */
function Contents({ manifest }: { manifest: Manifest }) {
  const entries = [
    ...manifest.tools.map((t) => [`Tool ${t.name}: ${t.description}`, t.command]),
    ...manifest.buttons.map((b) => [`Button "${b.label}" (${b.command ? "runs a command" : "fills in a message"})`, b.command ?? b.prompt!]),
    ...manifest.skills.map((s) => [`Skill ${s.name}: ${s.description}`, s.body]),
    ...manifest.agents.map((a) => [`Agent ${a.name} (${a.tools.join(", ")}): ${a.description}`, a.instructions]),
  ];
  return (
    <ul className="mt-2 space-y-2">
      {entries.map(([title, body]) => <li key={title} className="break-words">{title}<Code>{body}</Code></li>)}
      {!entries.length && <li>Nothing.</li>}
    </ul>
  );
}
