"use client";

import dynamic from "next/dynamic";
import { T, useT } from "@/lib/i18n/client";
import { AGENTS, type AgentId } from "@/lib/terminal/agents";
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type ReactNode, type RefObject } from "react";

import { Button } from "@/components/ui/button";
import { FILES_CHANGED } from "@/lib/files/signals";
import { problem } from "@/lib/ui/problem";
import { scoped } from "@/lib/ui/scope";
import { SHORTCUTS } from "@/lib/ui/shortcuts";

import type { ScreenHandle } from "./terminal-screen";

// The terminal library needs a browser and loads only when a terminal is shown.
const TerminalScreen = dynamic(() => import("./terminal-screen"), {
  ssr: false,
  loading: () => <p className="text-muted-foreground flex-1 text-sm"><T k="Loading the terminal…" /></p>,
});

/** `type` puts text on the line, for the user to check and send. */
export type TerminalHandle = { focus: () => void; type: (text: string) => void };

type Props = {
  projectId: string;
  scope: string;
  inputRef: RefObject<TerminalHandle | null>;
  /** Shows this agent's terminals instead of the sandbox's. */
  agent?: AgentId | null;
  /** Replaces the heading. */
  heading?: ReactNode;
};

type List = { terminals: { id: string }[]; running: boolean };

/** The terminal panel, with a switch to each terminal agent the server offers. */
export function TerminalPanel(
  { agents, agentFirst = false, ...props }: Omit<Props, "agent" | "heading"> & { agents: AgentId[]; agentFirst?: boolean },
) {
  const tr = useT();
  const [agent, setAgent] = useState<AgentId | null>(agentFirst ? agents[0] ?? null : null);
  const kinds = agentFirst ? [...agents, null] : [null, ...agents];
  const heading = agents.length > 0 && (
    <div className="flex shrink-0 flex-wrap gap-1" role="group" aria-label={tr("Terminal kind")}>
      {kinds.map((kind) => (
        <Button
          key={kind ?? "shell"} type="button" size="sm" variant={agent === kind ? "secondary" : "ghost"}
          aria-pressed={agent === kind} onClick={() => setAgent(kind)}
        >
          {kind ? tr("Run {name}", { name: AGENTS[kind].name }) : <T k={"Terminal"} />}
        </Button>
      ))}
    </div>
  );
  // A new key: each kind has its own sessions.
  return <Terminal key={agent ?? "shell"} {...props} agent={agent} heading={heading || undefined} />;
}

export function Terminal({ projectId, scope, inputRef, agent, heading }: Props) {
  const tr = useT();
  const base = `/api/projects/${projectId}/terminals`;
  const listUrl = scoped(agent ? `${base}?agent=${agent}` : base, scope);
  const section = useRef<HTMLElement>(null);
  const screen = useRef<ScreenHandle>(null);
  const wantFocus = useRef(false);
  const [testCommand, setTestCommand] = useState<string | null>(null);
  const [variables, setVariables] = useState<number | null>(null);
  const [terminals, setTerminals] = useState<string[]>();
  const [active, setActive] = useState("");
  const [agentRunning, setAgentRunning] = useState(false);
  const [opening, setOpening] = useState(false);
  const [message, setMessage] = useState("");
  /** Grows to reconnect the screen to a session that is still there. */
  const [attempt, setAttempt] = useState(0);

  useImperativeHandle(inputRef, () => ({
    focus: () => {
      if (screen.current) screen.current.focus();
      else wantFocus.current = true;
    },
    // No line breaks or control characters: they would send or run it.
    type: (text) => screen.current?.type(text.replace(/[\x00-\x1f\x7f-\x9f]+/g, " ")),
  }), []);

  const list = useCallback(async () => {
    const response = await fetch(listUrl).catch(() => null);
    if (!response?.ok) return null;
    const body = (await response.json()) as List;
    setAgentRunning(body.running);
    return body.terminals.map((t) => t.id);
  }, [listUrl]);

  const open = useCallback(async () => {
    setOpening(true);
    setMessage("");
    const response = await fetch(listUrl, {
      method: "POST", headers: { "content-type": "application/json" }, body: "{}",
    }).catch(() => null);
    if (response?.ok) {
      const { id } = (await response.json()) as { id: string };
      setTerminals((all) => [...(all ?? []), id]);
      setActive(id);
      wantFocus.current = true;
    } else {
      setMessage(await problem(response, tr("Could not start a terminal")));
      setTerminals((all) => all ?? []);
    }
    setOpening(false);
  }, [listUrl, tr]);

  // A shell starts only once the terminal is on screen: a hidden panel should not wake the sandbox.
  useEffect(() => {
    const element = section.current!;
    let started = false;
    const observer = new ResizeObserver(() => {
      if (started || !element.offsetWidth) return;
      started = true;
      observer.disconnect();
      void (async () => {
        const [found, info] = await Promise.all([
          list(),
          agent ? null : fetch(scoped(`/api/projects/${projectId}/terminal`, scope)).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        ]);
        setTestCommand(info?.testCommand ?? null);
        setVariables(info?.variables ?? null);
        if (!found) {
          setMessage(tr("Could not reach the sandbox."));
          setTerminals([]);
        } else if (found.length) {
          setTerminals(found);
          setActive(found[0]);
        } else await open();
      })();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [projectId, scope, agent, list, open, tr]);

  // Runs start and end with file changes, so this follows them without polling.
  useEffect(() => {
    const check = () => void list();
    window.addEventListener(FILES_CHANGED, check);
    return () => window.removeEventListener(FILES_CHANGED, check);
  }, [list]);

  // The screen appears after its code has loaded.
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      if (!wantFocus.current || !screen.current) return;
      wantFocus.current = false;
      screen.current.focus();
    }, 100);
    return () => clearInterval(timer);
  }, [active]);

  function remove(id: string) {
    const left = (terminals ?? []).filter((other) => other !== id);
    setTerminals(left);
    if (active === id) setActive(left[left.length - 1] ?? "");
  }

  async function ended(id: string) {
    const found = await list();
    if (found?.includes(id)) return setAttempt((n) => n + 1);
    remove(id);
    setMessage(tr("The terminal ended."));
  }

  function close(id: string) {
    remove(id);
    setMessage("");
    void fetch(`${base}/${id}`, { method: "DELETE" }).catch(() => {});
  }

  return (
    <section ref={section} aria-label={tr("Terminal")} className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex items-center gap-2">
        {heading ?? <h2 className="font-semibold" title={SHORTCUTS.terminal.label}><T k="Terminal" /></h2>}
        <div className="mr-auto flex min-w-0 items-center gap-1 overflow-x-auto">
          {terminals?.map((id, i) => (
            <span key={id} className={`flex shrink-0 items-center rounded-md border ${id === active ? "bg-muted" : ""}`}>
              <button
                type="button" aria-label={tr("Terminal {a0}", { a0: i + 1 })} aria-pressed={id === active}
                onClick={() => {
                  setActive(id);
                  wantFocus.current = true;
                }}
                className="py-0.5 pl-2.5 text-sm"
              >
                {i + 1}
              </button>
              <button
                type="button" aria-label={tr("Close terminal {a0}", { a0: i + 1 })} title={tr("Close and stop what runs in it")}
                onClick={() => close(id)} className="text-muted-foreground hover:text-foreground min-h-0! min-w-7 px-1.5 text-sm"
              >
                ×
              </button>
            </span>
          ))}
          {terminals && (
            <Button type="button" variant="ghost" size="sm" aria-label={tr("New terminal")} title={tr("New terminal")} disabled={opening} onClick={() => void open()}>
              +
            </Button>
          )}
        </div>
        {variables !== null && (
          <a
            className="text-muted-foreground shrink-0 text-xs underline" href={`/projects/${projectId}/settings#variables`}
            title={tr("Environment variables and secrets. A new terminal picks up changes.")}
          >
            {variables ? tr("{variables} variable{a1}", { variables: variables, a1: variables === 1 ? "" : "s" }) : <T k={"Add variables"} />}
          </a>
        )}
        {!agent && <Button
          type="button" variant="outline" disabled={!testCommand || !active}
          title={testCommand ?? tr("Set a test command in Settings")}
          onClick={() => {
            // Ctrl+U clears a half-typed line first.
            screen.current?.type(`\x15${testCommand}\r`);
            screen.current?.focus();
          }}
        >
          <T k="Run tests" />
        </Button>}
      </div>
      {agentRunning && active && (
        <p className="text-muted-foreground text-xs"><T k="An agent is working. Undoing its run also undoes what you change here now." /></p>
      )}
      {message && <p role="alert" className="text-sm">{message}</p>}
      {active ? (
        <TerminalScreen
          key={`${active}:${attempt}`} url={`${base}/${active}`} handleRef={screen} watch={Boolean(agent)} onEnd={() => void ended(active)}
        />
      ) : (
        <div className="text-muted-foreground flex flex-1 items-center justify-center rounded-md border text-sm">
          {!terminals || opening ? <T k={"Starting the terminal…"} /> : (
            <Button type="button" variant="outline" onClick={() => void open()}><T k="Start a terminal" /></Button>
          )}
        </div>
      )}
    </section>
  );
}
