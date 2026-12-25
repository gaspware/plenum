"use client";

import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { flash, flashable } from "@/lib/hardware/flash";
import { problem } from "@/lib/ui/problem";
import { scoped } from "@/lib/ui/scope";
import type { Outputs } from "@/sandbox/outputs";
import { SigningKey, useSigning } from "./signing";

const size = (bytes: number) =>
  bytes < 1024 ? `${bytes} B` : bytes < 1024 ** 2 ? `${(bytes / 1024).toFixed(0)} KB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`;

export function OutputsPanel({ projectId, scope, active }: { projectId: string; scope: string; active: boolean }) {
  const [outputs, setOutputs] = useState<Outputs>();
  const [error, setError] = useState("");
  const url = scoped(`/api/projects/${projectId}/outputs`, scope);
  const link = (path: string) => `${url}${url.includes("?") ? "&" : "?"}path=${encodeURIComponent(path)}`;

  /** What the last Flash press is doing. */
  const [flashing, setFlashing] = useState<{ path: string; message: string; failed?: boolean; busy: boolean }>();

  async function flashFile(path: string) {
    const show = (message: string, busy = true, failed = false) => setFlashing({ path, message, busy, failed });
    if (!("serial" in navigator)) {
      return show("This browser cannot reach USB devices. Use Chrome, Edge, Opera or Firefox 151 or newer on a computer. " +
        "Safari, iPhone and iPad cannot, and the page has to be served over HTTPS.", false, true);
    }
    // First, while the click still counts: the browser asks which device.
    const port = await navigator.serial.requestPort().catch(() => null);
    if (!port) return;
    try {
      show("Loading the firmware.");
      const response = await fetch(link(path)).catch(() => null);
      if (!response?.ok) throw new Error(await problem(response, "Could not load the firmware"));
      let last = "";
      await flash(port, path, new Uint8Array(await response.arrayBuffer()), (message) => show((last = message)));
      show(last, false);
    } catch (error) {
      show(error instanceof Error ? error.message : String(error), false, true);
    }
  }

  /** Counts presses of Refresh. */
  const [again, setAgain] = useState(0);

  const signing = useSigning(projectId, scope, active, () => setAgain((n) => n + 1));
  const signable = (path: string) => signing.enabled && signing.alias && /\.(apk|aab)$/i.test(path);

  // Looked up each time the tab is opened: a task may have built something since.
  useEffect(() => {
    if (!active) return;
    let stale = false;
    void (async () => {
      const response = await fetch(url).catch(() => null);
      const next = response?.ok ? ((await response.json()) as Outputs) : null;
      const failed = next ? "" : await problem(response, "Could not list the outputs");
      if (stale) return;
      setError(failed);
      if (next) setOutputs(next);
    })();
    return () => {
      stale = true;
    };
  }, [active, url, again]);

  return (
    <div className="space-y-3 text-sm">
      <div className="flex items-center gap-2">
        <p className="text-muted-foreground min-w-0 flex-1">
          Files in <code>outputs/</code>, <code>dist/</code>, <code>build/</code>, <code>out/</code>, <code>release/</code> and other build folders.
        </p>
        <Button type="button" size="sm" variant="outline" onClick={() => setAgain(again + 1)}>Refresh</Button>
      </div>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {outputs && !outputs.files.length && <p className="text-muted-foreground">Nothing built yet.</p>}
      {signing.enabled && <SigningKey signing={signing} />}
      {outputs?.folders.map((folder) => (
        <section key={folder} className="bg-card rounded-lg border">
          <h3 className="flex items-center gap-2 border-b px-3 py-2 font-medium">
            <span className="min-w-0 flex-1 break-all">{folder}/</span>
            <a className="shrink-0 underline" href={link(folder)} download>Download folder</a>
          </h3>
          <ul className="divide-y">
            {outputs.files
              // A file belongs to the deepest listed folder that holds it.
              .filter((file) => outputs.folders.filter((f) => file.path.startsWith(`${f}/`)).sort((a, b) => b.length - a.length)[0] === folder)
              .map((file) => (
                <li key={file.path} className="flex flex-wrap items-center gap-2 px-3 py-1.5">
                  <a className="min-w-0 flex-1 break-all underline" href={link(file.path)} download>{file.path.slice(folder.length + 1)}</a>
                  {signable(file.path) && (
                    <Button type="button" size="sm" variant="outline" disabled={!!signing.busy} onClick={() => void signing.sign(file.path)}>
                      {signing.busy === file.path ? "Signing…" : "Sign"}
                    </Button>
                  )}
                  <span className="text-muted-foreground shrink-0 text-xs">{size(file.size)}</span>
                  {flashable(file.path) && (
                    <Button
                      type="button" size="sm" variant="outline" disabled={flashing?.busy}
                      title="Write this firmware to a board connected to this computer by USB"
                      onClick={() => void flashFile(file.path)}
                    >
                      Flash
                    </Button>
                  )}
                  {flashing?.path === file.path && (
                    <p role={flashing.failed ? "alert" : "status"} className={`w-full text-xs ${flashing.failed ? "text-destructive" : "text-muted-foreground"}`}>
                      {flashing.message}
                    </p>
                  )}
                </li>
              ))}
          </ul>
        </section>
      ))}
      {outputs?.truncated && <p className="text-muted-foreground">Only the first {outputs.files.length} files are listed. Download a folder to get everything.</p>}
    </div>
  );
}
