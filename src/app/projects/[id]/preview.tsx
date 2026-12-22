"use client";

import { ExternalLink, Monitor, RotateCw, ScrollText, Smartphone, Square, Tablet, ArrowLeft, ArrowRight } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import type { PreviewState } from "@/lib/preview/process";
import { problem } from "@/lib/ui/problem";
import { useStored, writeStored } from "@/lib/ui/stored";
import { cn } from "@/lib/utils";
import { scoped } from "@/lib/ui/scope";

type Status = { problem?: string; origin?: string; state?: PreviewState; log?: string; command?: string; port?: number };

const DEVICES = [
  { name: "desktop", label: "Full width", width: "100%", Icon: Monitor },
  { name: "tablet", label: "Tablet width", width: "768px", Icon: Tablet },
  { name: "phone", label: "Phone width", width: "390px", Icon: Smartphone },
] as const;

const input = "bg-background min-w-0 rounded-md border px-2 py-1 text-sm";

export function Preview({ projectId, scope, active }: { projectId: string; scope: string; active: boolean }) {
  const url = scoped(`/api/projects/${projectId}/preview`, scope);
  const [status, setStatus] = useState<Status>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const [command, setCommand] = useState<string>();
  const [port, setPort] = useState<string>();
  const [path, setPath] = useState("/");
  const [typed, setTyped] = useState<string>();
  /** A new number loads the frame again, at `from`. */
  const [frame, setFrame] = useState({ key: 0, from: "/" });
  const iframe = useRef<HTMLIFrameElement>(null);
  const device = useStored<string>("plenum:preview:device", "desktop");
  const state = status?.state;

  const refresh = useCallback(async () => {
    const response = await fetch(url).catch(() => null);
    if (!response?.ok) return setError(await problem(response, "Could not check the preview"));
    setStatus(await response.json());
    setError("");
  }, [url]);

  useEffect(() => {
    if (!active) return;
    const first = setTimeout(refresh, 0);
    const timer = setInterval(refresh, state === "starting" ? 1500 : 6000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [active, refresh, state]);

  useEffect(() => {
    function receive(event: MessageEvent) {
      if (event.source !== iframe.current?.contentWindow || event.origin !== status?.origin) return;
      if (event.data?.plenum === "location" && typeof event.data.path === "string") setPath(event.data.path);
    }
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [status?.origin]);

  async function act(body: object) {
    setBusy(true);
    setError("");
    const response = await fetch(url, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    }).catch(() => null);
    if (!response?.ok) setError(await problem(response, "The preview could not be changed"));
    else {
      setEditing(false);
      setFrame((f) => ({ key: f.key + 1, from: path }));
      await refresh();
    }
    setBusy(false);
  }

  const commandValue = command ?? status?.command ?? "";
  const portValue = port ?? String(status?.port ?? 3000);
  const start = (event?: FormEvent) => {
    event?.preventDefault();
    void act({ action: "start", command: commandValue, port: Number(portValue) });
  };
  const send = (plenum: "back" | "forward" | "reload") =>
    status?.origin && iframe.current?.contentWindow?.postMessage({ plenum }, status.origin);
  const reload = () => setFrame((f) => ({ key: f.key + 1, from: path }));
  function go(event: FormEvent) {
    event.preventDefault();
    const next = `/${(typed ?? path).replace(/^\/+/, "")}`;
    setTyped(undefined);
    setPath(next);
    setFrame((f) => ({ key: f.key + 1, from: next }));
  }

  if (!status) return <p className="text-muted-foreground text-sm">{error || "Checking the sandbox…"}</p>;
  if (status.problem) {
    return (
      <div className="max-w-prose space-y-3 text-sm">
        <h2 className="text-base font-semibold">Set up the live preview</h2>
        <p>See your app beside the chat. It runs on its own address, so its code can’t touch Plenum.</p>
        <ol className="list-decimal space-y-1 pl-5">
          <li>Add a DNS record for a second hostname, such as <code>preview.your-domain</code>.</li>
          <li>In Coolify, add it as a second domain of <code>web</code>: <code>https://preview.your-domain:3001</code>.</li>
          <li>Set <code>PREVIEW_URL=https://preview.your-domain</code> and redeploy.</li>
        </ol>
        <p className="text-muted-foreground">{status.problem}</p>
      </div>
    );
  }

  const live = state === "running";
  const form = editing || state === "stopped" || state === "exited";
  const width = DEVICES.find((d) => d.name === device)?.width ?? "100%";

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      {(live || state === "starting") && (
        <div className="flex flex-wrap items-center gap-1">
          <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Back" title="Back" disabled={!live} onClick={() => send("back")}><ArrowLeft /></Button>
          <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Forward" title="Forward" disabled={!live} onClick={() => send("forward")}><ArrowRight /></Button>
          <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Reload" title="Reload" disabled={!live} onClick={reload}><RotateCw /></Button>
          <form onSubmit={go} className="flex min-w-32 flex-1">
            <input aria-label="Path" spellCheck={false} className={cn(input, "flex-1 font-mono")} value={typed ?? path}
              onChange={(e) => setTyped(e.target.value)} onBlur={() => setTyped(undefined)} />
          </form>
          <div role="group" aria-label="Preview width" className="hidden sm:flex">
            {DEVICES.map(({ name, label, Icon }) => (
              <Button key={name} type="button" variant={device === name ? "secondary" : "ghost"} size="icon" className="size-8"
                aria-label={label} title={label} aria-pressed={device === name} onClick={() => writeStored("plenum:preview:device", name)}><Icon /></Button>
            ))}
          </div>
          <Button asChild variant="ghost" size="icon" className="size-8">
            <a href={scoped(`/api/projects/${projectId}/preview/open?path=${encodeURIComponent(path)}`, scope)} target="_blank" rel="noopener" aria-label="Open in a new tab" title="Open in a new tab"><ExternalLink /></a>
          </Button>
          <Button type="button" variant={showLog ? "secondary" : "ghost"} size="icon" className="size-8" aria-label="Server log" title="Server log" aria-pressed={showLog} onClick={() => setShowLog(!showLog)}><ScrollText /></Button>
          <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Stop the app" title="Stop the app" disabled={busy} onClick={() => act({ action: "stop" })}><Square /></Button>
        </div>
      )}
      {form && (
        <form onSubmit={start} className="max-w-xl space-y-2 text-sm">
          {state === "exited" && <p role="alert" className="text-destructive font-medium">The app stopped. The log below says why.</p>}
          {state === "stopped" && <p>Run your app in the sandbox and see it here, before you commit.</p>}
          <label className="block space-y-1">
            <span className="font-medium">Start command</span>
            <input required className={cn(input, "w-full font-mono")} spellCheck={false} placeholder="npm run dev" value={commandValue} onChange={(e) => setCommand(e.target.value)} />
          </label>
          <label className="block space-y-1">
            <span className="font-medium">Port the app listens on</span>
            <input required type="number" min={1024} max={65535} className={cn(input, "w-28")} value={portValue} onChange={(e) => setPort(e.target.value)} />
          </label>
          <Button type="submit" size="sm" disabled={busy}>{busy ? "Starting…" : "Start preview"}</Button>
        </form>
      )}
      {error && <p role="alert" className="text-destructive text-sm">{error}</p>}
      {state === "starting" && (
        <p role="status" className="text-muted-foreground text-sm">
          Starting: waiting for port {status.port}. A first install can take a few minutes.{" "}
          <button type="button" className="underline" onClick={() => setEditing(!editing)}>Change command or port</button>
        </p>
      )}
      {live && (
        <div className="bg-muted/40 flex min-h-0 flex-1 justify-center overflow-auto rounded-md border">
          <iframe
            key={frame.key} ref={iframe} title="App preview" style={{ width }} className="h-full max-w-full shrink-0 bg-white"
            src={scoped(`/api/projects/${projectId}/preview/open?path=${encodeURIComponent(frame.from)}`, scope)}
            // Another origin, so same-origin here means the app's own. No top navigation.
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads"
            allow="clipboard-write"
          />
        </div>
      )}
      {(showLog || state === "starting" || state === "exited") && (
        <pre aria-label="Server log" tabIndex={0} className={cn("bg-muted overflow-auto rounded-md p-2 text-xs whitespace-pre-wrap", live ? "max-h-40" : "min-h-24 flex-1")}>
          {status.log || "No output yet."}
        </pre>
      )}
    </div>
  );
}
