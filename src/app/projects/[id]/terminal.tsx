"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { FILES_CHANGED } from "@/lib/files/signals";
import type { CommandResult } from "@/lib/terminal";

/** What the page keeps on screen; older output scrolls out. */
const DISPLAY_CAP = 200_000;

export function Terminal({ projectId }: { projectId: string }) {
  const url = `/api/projects/${projectId}/terminal`;
  const [testCommand, setTestCommand] = useState<string | null>(null);
  const [command, setCommand] = useState("");
  const [output, setOutput] = useState("");
  const [running, setRunning] = useState<AbortController | null>(null);
  const screen = useRef<HTMLPreElement>(null);

  useEffect(() => {
    fetch(url)
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => setTestCommand(body?.testCommand ?? null))
      .catch(() => {});
  }, [url]);

  useEffect(() => {
    screen.current?.scrollTo(0, screen.current.scrollHeight);
  }, [output]);

  const print = (text: string) => setOutput((all) => (all + text).slice(-DISPLAY_CAP));

  async function run(line: string) {
    const controller = new AbortController();
    setRunning(controller);
    print(`$ ${line}\n`);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ command: line }),
        signal: controller.signal,
      });
      if (!response.ok) return print(`${await response.text()}\n`);
      const { output, exitCode, timedOut } = (await response.json()) as CommandResult;
      print(output && !output.endsWith("\n") ? `${output}\n` : output);
      if (timedOut) print("[Failed: the command timed out and was stopped]\n");
      else if (exitCode !== 0) print(`[Failed: exit code ${exitCode}]\n`);
    } catch {
      print(controller.signal.aborted ? "[Stopped]\n" : "[The request failed]\n");
    } finally {
      setRunning(null);
      window.dispatchEvent(new Event(FILES_CHANGED));
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (running || !command.trim()) return;
    setCommand("");
    void run(command);
  }

  return (
    <section aria-label="Terminal" className="space-y-2">
      <div className="flex items-center gap-2">
        <h2 className="mr-auto font-semibold">Terminal</h2>
        {running && <Button type="button" variant="outline" onClick={() => running.abort()}>Stop</Button>}
        <Button
          type="button" variant="outline" disabled={!testCommand || Boolean(running)}
          title={testCommand ?? "Set a test command in Settings"} onClick={() => void run(testCommand!)}
        >
          Run tests
        </Button>
      </div>
      <pre ref={screen} className="bg-muted h-64 overflow-auto rounded-md p-3 font-mono text-xs whitespace-pre-wrap">
        {output}
        {running && "Running…"}
      </pre>
      <form onSubmit={submit} className="flex gap-2">
        <input
          aria-label="Command" value={command} onChange={(e) => setCommand(e.target.value)}
          autoComplete="off" spellCheck={false} className="grow rounded-md border p-2 font-mono text-sm"
        />
        <Button type="submit" disabled={Boolean(running)}>Run</Button>
      </form>
    </section>
  );
}
