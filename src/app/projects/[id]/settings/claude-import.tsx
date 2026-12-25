"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";
import { MAX_CUSTOM_CHARS } from "@/lib/agents/instructions";
import { EXPORT_PROMPT } from "@/lib/claude-project/rules";

type Result = { added: string[]; left: string[]; skipped: number; instructions: string };

export function ClaudeImport({ projectId, documents }: { projectId: string; documents: string[] }) {
  const router = useRouter();
  const api = `/api/projects/${projectId}/claude-import`;
  const [result, setResult] = useState<Result | null>(null);
  const [instructions, setInstructions] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function call(url: string, init: RequestInit) {
    setBusy(true);
    setMessage("");
    const response = await fetch(url, init).catch(() => null);
    setBusy(false);
    if (response?.ok) return response;
    setMessage((await response?.text()) || "That did not work. Try again.");
    return null;
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const response = await call(api, { method: "POST", body: new FormData(event.currentTarget) });
    if (!response) return;
    const found: Result = await response.json();
    setResult(found);
    setInstructions(found.instructions);
    router.refresh();
  }

  async function saveInstructions() {
    const saved = await call(`${api}/instructions`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: instructions }),
    });
    if (!saved) return;
    // The settings form above holds the old text until the page is loaded again.
    window.location.reload();
  }

  return (
    <Card className="space-y-3 text-sm">
      <h2 id="import" className="scroll-mt-4 text-base font-semibold">Move from a Claude project</h2>
      <p className="text-muted-foreground">
        Paste this into your Claude project, then upload the ZIP it makes. A memory export, or an account data
        export&apos;s projects.json, also works.
      </p>
      <pre className="bg-muted max-h-40 overflow-auto rounded-md p-3 text-xs whitespace-pre-wrap">{EXPORT_PROMPT}</pre>
      <Button type="button" variant="outline" size="sm" onClick={() => navigator.clipboard.writeText(EXPORT_PROMPT)}>
        Copy the prompt
      </Button>
      <form onSubmit={upload} className="space-y-2">
        <label className="block">
          ZIP or text files (up to 7 MB)
          <input type="file" name="files" multiple required className={field} />
        </label>
        <label className="block">
          Project name, only for an account export with several
          <input name="project" className={field} />
        </label>
        <Button type="submit" disabled={busy}>Import</Button>
      </form>
      {message && <p role="alert" className="text-destructive">{message}</p>}
      {result && (
        <p role="status">
          Imported {result.added.length} files.
          {result.left.length > 0 && ` Left out (not text, too large or secrets): ${result.left.join(", ")}.`}
          {result.skipped > 0 && ` ${result.skipped} more were too large to unpack.`}
        </p>
      )}
      {result?.instructions && (
        <div className="space-y-2">
          <label className="block">
            The instructions found. Read them before saving: agents will follow them.
            <textarea
              value={instructions} onChange={(e) => setInstructions(e.target.value)} rows={8} className={field}
              maxLength={MAX_CUSTOM_CHARS}
            />
          </label>
          {instructions.length > MAX_CUSTOM_CHARS && <p>Shorten them to {MAX_CUSTOM_CHARS} characters first.</p>}
          <Button
            type="button" onClick={saveInstructions}
            disabled={busy || !instructions.trim() || instructions.length > MAX_CUSTOM_CHARS}
          >
            Save as project instructions (replaces the current ones)
          </Button>
        </div>
      )}
      {documents.length > 0 && (
        <details>
          <summary className="cursor-pointer">{documents.length} imported files, which agents read when needed</summary>
          <ul className="mt-2 max-h-48 overflow-auto font-mono text-xs">
            {documents.map((name) => <li key={name}>{name}</li>)}
          </ul>
          <Button
            type="button" variant="outline" size="sm" className="mt-2" disabled={busy}
            onClick={async () => {
              if (await call(api, { method: "DELETE" })) {
                setResult(null);
                router.refresh();
              }
            }}
          >
            Remove them all
          </Button>
        </details>
      )}
    </Card>
  );
}
