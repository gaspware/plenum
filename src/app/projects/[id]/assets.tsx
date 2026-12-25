"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";

import { msg } from "@/lib/i18n";
import { T, useT } from "@/lib/i18n/client";
import { field } from "@/components/page";
import { Button } from "@/components/ui/button";
import {
  assetKind, extension, MAX_SECONDS, MAX_UPLOAD_BYTES, MIN_SECONDS, type AssetKind, type ImageProvider,
} from "@/lib/assets/shared";
import { FILES_CHANGED } from "@/lib/files/signals";
import { problem } from "@/lib/ui/problem";
import { scoped } from "@/lib/ui/scope";

const ModelViewer = dynamic(() => import("./model-viewer"), { ssr: false });

const PAGE = 48;
const KINDS: { kind: AssetKind; label: string }[] = [
  { kind: "image", label: msg("Images") }, { kind: "sound", label: msg("Sounds") }, { kind: "model", label: msg("3D models") },
];
/** A checkerboard, so that see-through sprites show. */
const CHECKER = "bg-[repeating-conic-gradient(#8883_0_25%,transparent_0_50%)] bg-[length:16px_16px]";

type Sources = { images: ImageProvider[]; sound: boolean };
type Props = { projectId: string; scope: string; active: boolean; paths?: string[] };

export function AssetsPanel({ projectId, scope, active, paths }: Props) {
  const tr = useT();
  const [kind, setKind] = useState<AssetKind>("image");
  const [filter, setFilter] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [selected, setSelected] = useState<string>();
  /** Bumped after a file changes, so that it is loaded again. */
  const [version, setVersion] = useState(0);
  const [sources, setSources] = useState<Sources>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const base = scoped(`/api/projects/${projectId}/asset`, scope);
  const and = base.includes("?") ? "&" : "?";
  const url = (path: string) => `${base}${and}path=${encodeURIComponent(path)}&v=${version}`;

  useEffect(() => {
    if (!active) return;
    let stale = false;
    void (async () => {
      const response = await fetch(base).catch(() => null);
      if (response?.ok && !stale) setSources((await response.json()) as Sources);
    })();
    return () => {
      stale = true;
    };
  }, [active, base]);

  const matches = (paths ?? []).filter((p) => assetKind(p) === kind && p.toLowerCase().includes(filter.toLowerCase())).sort();
  const open = selected && paths?.includes(selected) && assetKind(selected) === kind ? selected : undefined;

  /** True when it worked. */
  async function send(address: string, init: RequestInit, fallback: string) {
    setBusy(true);
    setError("");
    const response = await fetch(address, init).catch(() => null);
    if (!response?.ok) setError(await problem(response, fallback));
    else {
      setVersion((v) => v + 1);
      window.dispatchEvent(new Event(FILES_CHANGED));
    }
    setBusy(false);
    return response?.ok ? response : null;
  }

  async function replace(path: string, file: File) {
    if (file.size > MAX_UPLOAD_BYTES) return setError(tr("Choose a file of at most 9 MB."));
    if (extension(file.name) !== extension(path)) return setError(tr("Choose a .{a0} file.", { a0: extension(path) }));
    await send(url(path), { method: "PUT", body: file }, tr("Could not replace the file"));
  }

  async function generate(form: HTMLFormElement) {
    const data = new FormData(form);
    const response = await send(base, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind, path: data.get("path"), prompt: data.get("prompt"), provider: data.get("provider"),
        seconds: data.get("seconds"), transparent: data.has("transparent"), loop: data.has("loop"),
      }),
    }, tr("Could not generate the file"));
    if (response) setSelected(((await response.json()) as { path: string }).path);
  }

  const canMake = kind === "image" ? Boolean(sources?.images.length) : kind === "sound" && sources?.sound;

  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        {KINDS.map((k) => (
          <Button
            key={k.kind} type="button" size="sm" variant={kind === k.kind ? "default" : "outline"} aria-pressed={kind === k.kind}
            onClick={() => { setKind(k.kind); setShown(PAGE); setError(""); }}
          >
            {tr(k.label)}
          </Button>
        ))}
        <input
          type="search" aria-label={tr("Filter assets")} placeholder={tr("Filter")} value={filter}
          onChange={(e) => { setFilter(e.target.value); setShown(PAGE); }}
          className="bg-background min-w-0 flex-1 rounded-md border px-2 py-1"
        />
      </div>

      {kind !== "model" && sources && (canMake ? (
        <details className="bg-card rounded-lg border p-3">
          <summary className="cursor-pointer font-medium"><T k="Generate {a0}" v={{ a0: kind === "image" ? tr("an image") : tr("a sound") }} /></summary>
          <form key={kind} className="mt-2 space-y-2" onSubmit={(e) => { e.preventDefault(); void generate(e.currentTarget); }}>
            <label className="block">
              <T k="Description" />
              <textarea name="prompt" required rows={2} maxLength={4000} className={field} />
            </label>
            <label className="block">
              <T k="Save as" />
              <input name="path" required className={field} defaultValue={kind === "image" ? "assets/image.png" : "assets/sound.mp3"} />
            </label>
            {kind === "image" ? (
              <div className="flex flex-wrap items-center gap-3">
                <label>
                  <T k="With" />{" "}
                  <select name="provider" className="bg-background rounded-md border p-1">
                    {sources.images.map((p) => <option key={p} value={p}>{p === "openai" ? <T k={"OpenAI"} /> : <T k={"Google"} />}</option>)}
                  </select>
                </label>
                <label className="flex items-center gap-1"><input type="checkbox" name="transparent" />{" "}<T k="Transparent (OpenAI)" /></label>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <label>
                  <T k="Seconds" />{" "}
                  <input type="number" name="seconds" min={MIN_SECONDS} max={MAX_SECONDS} step={0.5} defaultValue={2} className="bg-background w-20 rounded-md border p-1" />
                </label>
                <label className="flex items-center gap-1"><input type="checkbox" name="loop" />{" "}<T k="Loops" /></label>
              </div>
            )}
            <p className="text-muted-foreground"><T k="Uses your API key, costs money and counts toward your budgets. An existing file is overwritten." /></p>
            <Button type="submit" size="sm" disabled={busy}>{busy ? <T k={"Working…"} /> : <T k={"Generate"} />}</Button>
          </form>
        </details>
      ) : (
        <p className="text-muted-foreground">
          <T k="To generate {a0} in <0>Settings</0>." v={{ a0: kind === "image" ? tr("images, add an OpenAI or Google key") : tr("sounds, add an ElevenLabs key") }} c={[<a key="0" className="underline" href="/settings" />]} />
        </p>
      ))}

      {error && <p role="alert" className="text-destructive">{tr(error)}</p>}

      {open && (
        <section className="bg-card space-y-2 rounded-lg border p-3">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="min-w-0 flex-1 font-medium break-all">{open}</h3>
            <label className="cursor-pointer underline">
              <T k="Replace" />
              <input
                type="file" accept={`.${extension(open)}`} disabled={busy} className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void replace(open, file);
                }}
              />
            </label>
            <a className="underline" href={url(open)} download={open.split("/").at(-1)}><T k="Download" /></a>
            <button type="button" className="underline" onClick={() => setSelected(undefined)}><T k="Close" /></button>
          </div>
          {/* An <img> runs no scripts, even for an SVG. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {kind === "image" && <img src={url(open)} alt={open} className={`${CHECKER} mx-auto max-h-96 max-w-full object-contain`} />}
          {kind === "sound" && <audio key={url(open)} src={url(open)} controls className="w-full" />}
          {kind === "model" && <ModelViewer key={url(open)} path={open} url={url} paths={paths ?? []} />}
        </section>
      )}

      {paths && !matches.length && <p className="text-muted-foreground"><T k="No {a0} here." v={{ a0: tr(KINDS.find((k) => k.kind === kind)!.label).toLowerCase() }} /></p>}
      <ul className={kind === "image" ? "grid grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-2" : "divide-y"}>
        {matches.slice(0, shown).map((path) => (
          <li key={path} className="min-w-0">
            <button type="button" onClick={() => setSelected(path)} aria-current={open === path} className="hover:bg-muted w-full rounded-md p-1 text-left">
              {kind === "image" && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={url(path)} alt="" loading="lazy" className={`${CHECKER} mb-1 h-24 w-full object-contain`} />
              )}
              <span className={kind === "image" ? "block truncate text-xs" : "break-all"} title={path}>
                {kind === "image" ? path.split("/").at(-1) : path}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {matches.length > shown && (
        <Button type="button" size="sm" variant="outline" onClick={() => setShown(shown + PAGE)}><T k="Show more ({a0})" v={{ a0: matches.length - shown }} /></Button>
      )}
    </div>
  );
}
