"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type RefObject } from "react";

import { Button } from "@/components/ui/button";
import { FILES_CHANGED } from "@/lib/files/signals";
import type { CommandResult } from "@/lib/terminal";
import { remember } from "@/lib/ui/lists";
import { problem } from "@/lib/ui/problem";
import { SHORTCUTS } from "@/lib/ui/shortcuts";
import { readStored, writeStored } from "@/lib/ui/stored";
import { scoped } from "@/lib/ui/scope";

/** What the page keeps on screen; older output scrolls out. */
const DISPLAY_CAP = 200_000;
const MAX_HISTORY = 100;

type Props = { projectId: string; scope: string; inputRef: RefObject<HTMLInputElement | null> };

export function Terminal({ projectId, scope, inputRef }: Props) {
  const historyKey = `plenum:history:${projectId}`;
  /** How far back the arrow keys are (-1: the line being typed), and that line. */
  const recall = useRef({ at: -1, typed: "" });
  const url = scoped(`/api/projects/${projectId}/terminal`, scope);
  const [testCommand, setTestCommand] = useState<string | null>(null);
  const [variables, setVariables] = useState<number | null>(null);
  const [command, setCommand] = useState("");
  const [output, setOutput] = useState("");
  const [running, setRunning] = useState<AbortController | null>(null);
  const screen = useRef<HTMLPreElement>(null);

  useEffect(() => {
    fetch(url)
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => {
        setTestCommand(body?.testCommand ?? null);
        setVariables(body?.variables ?? null);
      })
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
      if (!response.ok) return print(`${await problem(response, "The command could not run")}\n`);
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
    recall.current.at = -1;
    writeStored(historyKey, remember(readStored<string[]>(historyKey, []), command, MAX_HISTORY));
    void run(command);
  }

  function browse(event: KeyboardEvent) {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const history = readStored<string[]>(historyKey, []);
    const { at } = recall.current;
    const next = Math.max(-1, Math.min(history.length - 1, at + (event.key === "ArrowUp" ? 1 : -1)));
    if (next === at) return;
    if (at === -1) recall.current.typed = command;
    recall.current.at = next;
    setCommand(next === -1 ? recall.current.typed : history[next]);
  }

  return (
    <section aria-label="Terminal" className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex items-center gap-2">
        <h2 className="mr-auto font-semibold" title={SHORTCUTS.terminal.label}>Terminal</h2>
        {variables !== null && (
          <a
            className="text-muted-foreground text-xs underline" href={`/projects/${projectId}/settings#variables`}
            title="Environment variables and secrets that commands can read"
          >
            {variables ? `${variables} variable${variables === 1 ? "" : "s"}` : "Add variables"}
          </a>
        )}
        {running && <Button type="button" variant="outline" onClick={() => running.abort()}>Stop</Button>}
        <Button
          type="button" variant="outline" disabled={!testCommand || Boolean(running)}
          title={testCommand ?? "Set a test command in Settings"} onClick={() => void run(testCommand!)}
        >
          Run tests
        </Button>
      </div>
      <pre ref={screen} className="bg-muted min-h-0 flex-1 overflow-auto rounded-md p-3 font-mono text-xs whitespace-pre-wrap">
        {output || (!running && <span className="text-muted-foreground">Commands run in the project&apos;s sandbox.</span>)}
        {running && "Running…"}
      </pre>
      <form onSubmit={submit} className="flex gap-2">
        <input
          ref={inputRef} aria-label="Command" placeholder="Command, such as ls" value={command} onKeyDown={browse}
          onChange={(e) => { setCommand(e.target.value); recall.current.at = -1; }}
          autoComplete="off" spellCheck={false} className="min-w-0 grow rounded-md border p-2 font-mono text-sm"
        />
        <Button type="submit" disabled={Boolean(running)}>Run</Button>
      </form>
    </section>
  );
}
