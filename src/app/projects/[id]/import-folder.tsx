"use client";

import { useRef, useState } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { FILES_CHANGED } from "@/lib/files/signals";
import type { ImportResult } from "@/lib/import";
import {
  isImportPath, isSecret, isSkipped, MAX_BATCH_BYTES, MAX_BATCH_FILES, MAX_IMPORT_BYTES, MAX_IMPORT_FILE, MAX_IMPORT_FILES,
} from "@/lib/import/rules";

function base64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** Uploads a folder's files into the checkout on screen. Likely secrets stay on this computer. */
export function ImportFolder({ projectId, scope }: { projectId: string; scope: string }) {
  const tr = useT();
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<{ busy: boolean; text: string }>({ busy: false, text: "" });

  async function upload(chosen: File[]) {
    const files: { path: string; file: File }[] = [];
    let secrets = 0;
    let large = 0;
    for (const file of chosen) {
      // The first part is the chosen folder's own name.
      const path = file.webkitRelativePath.split("/").slice(1).join("/");
      if (isSkipped(path) || !isImportPath(path)) continue;
      if (file.size > MAX_IMPORT_FILE) large++;
      else if (isSecret(path, await file.slice(0, 4096).text())) secrets++;
      else files.push({ path, file });
    }
    const size = files.reduce((sum, { file }) => sum + file.size, 0);
    if (files.length > MAX_IMPORT_FILES || size > MAX_IMPORT_BYTES) {
      return setState({ busy: false, text: tr("Too much to import: at most {MAX_IMPORT_FILES} files and {a1} MB.", { MAX_IMPORT_FILES: MAX_IMPORT_FILES, a1: MAX_IMPORT_BYTES / 1024 / 1024 }) });
    }
    if (!files.length) return setState({ busy: false, text: tr("No files to import.") });
    if (!window.confirm(tr("Import {length} files? Files with the same path are overwritten.", { length: files.length }))) return;

    let written = 0;
    let failed = 0;
    for (let start = 0; start < files.length; ) {
      let end = start;
      let bytes = 0;
      while (end < files.length && end - start < MAX_BATCH_FILES && bytes + files[end].file.size <= MAX_BATCH_BYTES) {
        bytes += files[end++].file.size;
      }
      setState({ busy: true, text: tr("Importing {start} of {length}…", { start: start, length: files.length }) });
      const batch = await Promise.all(files.slice(start, end).map(async ({ path, file }) => ({ path, content: await base64(file) })));
      const response = await fetch(`/api/projects/${projectId}/import${scope ? `?conversation=${scope}` : ""}`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ files: batch }),
      });
      if (!response.ok) throw new Error((await response.text()) || tr("The import failed."));
      const result: ImportResult = await response.json();
      written += result.written.length;
      failed += result.failed.length;
      secrets += result.secrets.length;
      start = end;
    }
    const notes = [
      secrets && tr("{secrets} likely secret files left out", { secrets: secrets }),
      large && tr("{large} files over 2 MB left out", { large: large }),
      failed && `${failed} failed`,
    ].filter(Boolean);
    setState({ busy: false, text: [tr("Imported {written} files.", { written: written }), ...notes].join(" · ") });
  }

  return (
    <>
      <Button type="button" variant="outline" size="sm" className="col-span-2" disabled={state.busy} onClick={() => input.current?.click()}>
        <T k="Import folder" />
      </Button>
      <input
        ref={input} type="file" multiple hidden
        {...{ webkitdirectory: "" }}
        onChange={(e) => {
          const chosen = [...(e.target.files ?? [])];
          e.target.value = "";
          if (!chosen.length) return;
          void upload(chosen)
            .catch((error: Error) => setState({ busy: false, text: error.message }))
            .finally(() => window.dispatchEvent(new Event(FILES_CHANGED)));
        }}
      />
      {state.text && <p role="status" className="text-muted-foreground col-span-2 text-xs">{state.text}</p>}
    </>
  );
}
