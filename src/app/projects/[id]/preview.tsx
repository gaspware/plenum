"use client";

import { ExternalLink, Monitor, RotateCw, ScrollText, Smartphone, Square, SquareMousePointer, Tablet, ArrowLeft, ArrowRight, Columns3 } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";

import { msg } from "@/lib/i18n";
import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { ASK_AI } from "@/lib/files/signals";
import { changeRequest, readPicked, type Picked } from "@/lib/preview/pick";
import type { PreviewState } from "@/lib/preview/process";
import { problem } from "@/lib/ui/problem";
import { useStored, writeStored } from "@/lib/ui/stored";
import { cn } from "@/lib/utils";
import { scoped } from "@/lib/ui/scope";
import { TestLinks } from "./test-links";
import { VoiceButton } from "./voice";

type Status = { problem?: string; origin?: string; state?: PreviewState; log?: string; command?: string; port?: number; expo?: boolean };

const DEVICES = [
  { name: "desktop", label: msg("Full width"), width: "100%", Icon: Monitor },
  { name: "tablet", label: msg("Tablet width"), width: "768px", Icon: Tablet },
  { name: "phone", label: msg("Phone width"), width: "390px", Icon: Smartphone },
  { name: "all", label: msg("Phone, tablet and desktop at once"), width: "100%", Icon: Columns3 },
] as const;

/** The screens shown together, in CSS pixels. */
const SCREENS = [{ name: msg("Phone"), width: 390 }, { name: msg("Tablet"), width: 768 }, { name: msg("Desktop"), width: 1280 }];
const GAP = 8;
const LABEL = 20;

const input = "bg-background min-w-0 rounded-md border px-2 py-1 text-sm";

type Props = { projectId: string; scope: string; active: boolean; canAsk: boolean };

export function Preview({ projectId, scope, active, canAsk }: Props) {
  const tr = useT();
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
  /** `picking` waits for a click in the preview; then `picked` waits for the user's words. */
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<{ element: Picked; path: string }>();
  const [wanted, setWanted] = useState("");
  const [sent, setSent] = useState(false);
  const [phone, setPhone] = useState<{ url: string; qr: string }>();
  /** One frame, or one per screen. */
  const iframes = useRef(new Set<HTMLIFrameElement>());
  const register = useCallback((element: HTMLIFrameElement) => {
    iframes.current.add(element);
    return () => void iframes.current.delete(element);
  }, []);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const measure = useCallback((element: HTMLDivElement) => {
    const observer = new ResizeObserver(([entry]) => setRoom(entry.contentRect));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const device = useStored<string>("plenum:preview:device", "desktop");
  const state = status?.state;

  const refresh = useCallback(async () => {
    const response = await fetch(url).catch(() => null);
    if (!response?.ok) return setError(await problem(response, tr("Could not check the preview")));
    setStatus(await response.json());
    setError("");
  }, [url, tr]);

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
      if (event.origin !== status?.origin || ![...iframes.current].some((f) => f.contentWindow === event.source)) return;
      if (event.data?.plenum === "location" && typeof event.data.path === "string") setPath(event.data.path);
      if (!picking) return;
      if (event.data?.plenum === "pick-cancelled") setPicking(false);
      const element = event.data?.plenum === "picked" && readPicked(event.data.element);
      if (element) {
        setPicked({ element, path });
        setPicking(false);
        for (const f of iframes.current) f.contentWindow?.postMessage({ plenum: "pick-cancel" }, event.origin);
      }
    }
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [status?.origin, picking, path]);

  async function act(body: object) {
    setBusy(true);
    setError("");
    const response = await fetch(url, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    }).catch(() => null);
    if (!response?.ok) setError(await problem(response, tr("The preview could not be changed")));
    else {
      setEditing(false);
      setFrame((f) => ({ key: f.key + 1, from: path }));
      await refresh();
    }
    setBusy(false);
  }

  async function openOnPhone() {
    if (phone) return setPhone(undefined);
    const response = await fetch(scoped(`/api/projects/${projectId}/preview/phone`, scope), { method: "POST" }).catch(() => null);
    if (!response?.ok) return setError(await problem(response, tr("Could not make the code")));
    setPhone(await response.json());
  }

  const commandValue = command ?? status?.command ?? "";
  const portValue = port ?? String(status?.port ?? 3000);
  const start = (event?: FormEvent) => {
    event?.preventDefault();
    void act({ action: "start", command: commandValue, port: Number(portValue) });
  };
  const send = (plenum: "back" | "forward" | "reload" | "pick" | "pick-cancel") =>
    status?.origin && iframes.current.forEach((f) => f.contentWindow?.postMessage({ plenum }, status.origin!));
  const reload = () => setFrame((f) => ({ key: f.key + 1, from: path }));
  function pick() {
    send(picking ? "pick-cancel" : "pick");
    setPicking(!picking);
    setPicked(undefined);
    setSent(false);
  }
  function ask(event: FormEvent) {
    event.preventDefault();
    if (!picked || !wanted.trim()) return;
    window.dispatchEvent(new CustomEvent(ASK_AI, { detail: changeRequest(wanted, picked.path, picked.element) }));
    setPicked(undefined);
    setWanted("");
    setSent(true);
  }
  function go(event: FormEvent) {
    event.preventDefault();
    const next = `/${(typed ?? path).replace(/^\/+/, "")}`;
    setTyped(undefined);
    setPath(next);
    setFrame((f) => ({ key: f.key + 1, from: next }));
  }

  if (!status) return <p className="text-muted-foreground text-sm">{error || <T k={"Checking the sandbox…"} />}</p>;
  if (status.problem) {
    return (
      <div className="max-w-prose space-y-3 text-sm">
        <h2 className="text-base font-semibold"><T k="Set up the live preview" /></h2>
        <p><T k="See your app beside the chat. It runs on its own address, so its code can’t touch Plenum." /></p>
        <ol className="list-decimal space-y-1 pl-5">
          <li><T k="Add a DNS record for a second hostname, such as <0>preview.your-domain</0>." c={[<code key="0" />]} /></li>
          <li><T k="In Coolify, add it as a second domain of <0>web</0>: <1>https://preview.your-domain:3001</1>." c={[<code key="0" />, <code key="1" />]} /></li>
          <li><T k="Set <0>PREVIEW_URL=https://preview.your-domain</0> and redeploy." c={[<code key="0" />]} /></li>
        </ol>
        <p className="text-muted-foreground">{tr(status.problem)}</p>
      </div>
    );
  }

  const live = state === "running";
  const form = editing || state === "stopped" || state === "exited";
  const width = DEVICES.find((d) => d.name === device)?.width ?? "100%";

  const frameAt = (title: string, style: CSSProperties, className: string) => (
    <iframe
      key={frame.key} ref={register} title={title} onLoad={() => setPicking(false)} style={style} className={className}
      src={scoped(`/api/projects/${projectId}/preview/open?path=${encodeURIComponent(frame.from)}`, scope)}
      // Another origin, so same-origin here means the app's own. No top navigation.
      sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads"
      allow="clipboard-write"
    />
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      {(live || state === "starting") && (
        <div className="flex flex-wrap items-center gap-1">
          <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={tr("Back")} title={tr("Back")} disabled={!live} onClick={() => send("back")}><ArrowLeft /></Button>
          <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={tr("Forward")} title={tr("Forward")} disabled={!live} onClick={() => send("forward")}><ArrowRight /></Button>
          <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={tr("Reload")} title={tr("Reload")} disabled={!live} onClick={reload}><RotateCw /></Button>
          <form onSubmit={go} className="flex min-w-32 flex-1">
            <input aria-label={tr("Path")} spellCheck={false} className={cn(input, "flex-1 font-mono")} value={typed ?? path}
              onChange={(e) => setTyped(e.target.value)} onBlur={() => setTyped(undefined)} />
          </form>
          {canAsk && (
            <Button type="button" variant={picking ? "secondary" : "ghost"} size="icon" className="size-8" aria-label={tr("Click to change")} title={tr("Click to change: pick something in the app and say what to change")} aria-pressed={picking} disabled={!live} onClick={pick}><SquareMousePointer /></Button>
          )}
          <div role="group" aria-label={tr("Preview width")} className="hidden sm:flex">
            {DEVICES.map(({ name, label, Icon }) => (
              <Button key={name} type="button" variant={device === name ? "secondary" : "ghost"} size="icon" className="size-8"
                aria-label={tr(label)} title={tr(label)} aria-pressed={device === name} onClick={() => writeStored("plenum:preview:device", name)}><Icon /></Button>
            ))}
          </div>
          {status.expo && live && (
            <Button type="button" variant={phone ? "secondary" : "ghost"} size="sm" aria-pressed={!!phone} onClick={() => void openOnPhone()}><T k="Open on phone" /></Button>
          )}
          <Button asChild variant="ghost" size="icon" className="size-8">
            <a href={scoped(`/api/projects/${projectId}/preview/open?path=${encodeURIComponent(path)}`, scope)} target="_blank" rel="noopener" aria-label={tr("Open in a new tab")} title={tr("Open in a new tab")}><ExternalLink /></a>
          </Button>
          <Button type="button" variant={showLog ? "secondary" : "ghost"} size="icon" className="size-8" aria-label={tr("Server log")} title={tr("Server log")} aria-pressed={showLog} onClick={() => setShowLog(!showLog)}><ScrollText /></Button>
          <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={tr("Stop the app")} title={tr("Stop the app")} disabled={busy} onClick={() => act({ action: "stop" })}><Square /></Button>
        </div>
      )}
      {(live || state === "stopped" || state === "exited") && <TestLinks projectId={projectId} scope={scope} />}
      {form && (
        <form onSubmit={start} className="max-w-xl space-y-2 text-sm">
          {state === "exited" && <p role="alert" className="text-destructive font-medium"><T k="The app stopped. The log below says why." /></p>}
          {state === "stopped" && <p><T k="Run your app in the sandbox and see it here, before you commit." /></p>}
          <label className="block space-y-1">
            <span className="font-medium"><T k="Start command" /></span>
            <input required className={cn(input, "w-full font-mono")} spellCheck={false} placeholder={tr("npm run dev")} value={commandValue} onChange={(e) => setCommand(e.target.value)} />
          </label>
          <label className="block space-y-1">
            <span className="font-medium"><T k="Port the app listens on" /></span>
            <input required type="number" min={1024} max={65535} className={cn(input, "w-28")} value={portValue} onChange={(e) => setPort(e.target.value)} />
          </label>
          <Button type="submit" size="sm" disabled={busy}>{busy ? <T k={"Starting…"} /> : <T k={"Start preview"} />}</Button>
        </form>
      )}
      {error && <p role="alert" className="text-destructive text-sm">{tr(error)}</p>}
      {state === "starting" && (
        <p role="status" className="text-muted-foreground text-sm">
          <T k="Starting: waiting for port {port}. A first install can take a few minutes." v={{ port: status.port }} />{" "}
          <button type="button" className="underline" onClick={() => setEditing(!editing)}><T k="Change command or port" /></button>
        </p>
      )}
      {live && phone && (
        <div className="bg-card flex flex-wrap items-center gap-3 rounded-md border p-2 text-sm">
          {/* eslint-disable-next-line @next/next/no-img-element -- a data: URL made by the server */}
          <img src={phone.qr} alt={tr("QR code that opens the app in Expo Go")} width={160} height={160} className="rounded bg-white" />
          <div className="min-w-48 flex-1 space-y-1">
            <p><T k="Scan with your Android phone’s camera, or in Expo Go. On this phone already? <0>Open in Expo Go</0>." c={[<a key="0" className="underline" href={phone.url} />]} /></p>
            <p className="text-muted-foreground">
              <T k="Works for 4 hours. Anyone who has this code, or shares your phone’s internet address meanwhile, can load the app: don’t pass it on." />
            </p>
          </div>
        </div>
      )}
      {live && picking && <p role="status" className="text-muted-foreground text-sm"><T k="Click what you want to change. Escape cancels." /></p>}
      {live && sent && <p role="status" className="text-muted-foreground text-sm"><T k="Sent. Follow it in the chat." /></p>}
      {live && picked && (
        <form onSubmit={ask} className="bg-card space-y-1 rounded-md border p-2 text-sm">
          <p className="text-muted-foreground truncate font-mono text-xs" title={picked.element.selector}>
            {picked.element.selector}{picked.element.text && ` “${picked.element.text}”`}
          </p>
          <div className="flex items-center gap-1">
            <input autoFocus aria-label={tr("What should change?")} placeholder={tr("What should change?")} className={cn(input, "flex-1")} value={wanted}
              onChange={(e) => setWanted(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setPicked(undefined)} />
            <VoiceButton onText={(text) => setWanted(wanted.trim() ? `${wanted.trimEnd()} ${text}` : text)} onError={setError} />
            <Button type="submit" size="sm" disabled={!wanted.trim()}><T k="Send" /></Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setPicked(undefined)}><T k="Cancel" /></Button>
          </div>
        </form>
      )}
      {live && (
        <div className="bg-muted/40 flex min-h-0 flex-1 justify-center overflow-auto rounded-md border">
          {device === "all" ? (
            <div ref={measure} className="flex h-full w-full items-start justify-center" style={{ gap: GAP }}>
              {SCREENS.map(({ name, width: screen }) => {
                const scale = Math.min(1, Math.max(0, room.width - GAP * (SCREENS.length - 1)) / SCREENS.reduce((sum, s) => sum + s.width, 0));
                const height = Math.max(0, room.height - LABEL);
                return (
                  <figure key={name} className="shrink-0 overflow-hidden" style={{ width: screen * scale }}>
                    <figcaption className="text-muted-foreground truncate text-center text-xs" style={{ height: LABEL }}><T k="{name} · {screen}px" v={{ name: tr(name), screen: screen }} /></figcaption>
                    <div className="overflow-hidden" style={{ height }}>
                      {scale > 0 && frameAt(`${name} preview`, { width: screen, height: height / scale, transform: `scale(${scale})`, transformOrigin: "top left" }, "bg-white")}
                    </div>
                  </figure>
                );
              })}
            </div>
          ) : frameAt(tr("App preview"), { width }, "h-full max-w-full shrink-0 bg-white")}
        </div>
      )}
      {(showLog || state === "starting" || state === "exited") && (
        <pre aria-label={tr("Server log")} tabIndex={0} className={cn("bg-muted overflow-auto rounded-md p-2 text-xs whitespace-pre-wrap", live ? "max-h-40" : "min-h-24 flex-1")}>
          {status.log || <T k={"No output yet."} />}
        </pre>
      )}
    </div>
  );
}
