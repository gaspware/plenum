"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";

import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { ASK_AI, OPEN_CONVERSATION } from "@/lib/files/signals";
import { remember } from "@/lib/ui/lists";
import { SHORTCUTS, useShortcut } from "@/lib/ui/shortcuts";
import { readStored, useStored, writeStored } from "@/lib/ui/stored";
import { cn } from "@/lib/utils";

import { Changes } from "./changes";
import { Chat } from "./chat";
import { CiNotice, CiPanel, useCi } from "./ci";
import { Editor } from "./editor";
import { FileTree, useFiles } from "./files";
import { Preview } from "./preview";
import { Publish } from "./publish";
import { QuickOpen } from "./quick-open";
import { ResizeHandle } from "./resize-handle";
import { ShortcutsHelp } from "./shortcuts-help";
import { Terminal } from "./terminal";

/** What a narrow screen shows, one at a time. */
const MOBILE = ["files", "editor", "preview", "terminal", "chat"] as const;
/** The tabs of the editor area. */
const VIEWS = ["editor", "preview", "plan", "changes", "github", "ci"] as const;
const MAX_RECENT = 10;

type Props = {
  projectId: string; repository: string; branch: string; conversations: { id: string; title: string }[];
  linked?: string;
  hasModels: boolean;
};

export function Workspace({ projectId, repository, branch, conversations, linked, hasModels }: Props) {
  const [mobile, setMobile] = useState<(typeof MOBILE)[number]>("chat");
  const [view, setView] = useState<(typeof VIEWS)[number]>("editor");
  const [path, setPath] = useState<string>();
  const [dirty, setDirty] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [planTarget, setPlanTarget] = useState<HTMLElement | null>(null);
  const [hasPlan, setHasPlan] = useState(false);
  const terminalInput = useRef<HTMLInputElement>(null);
  const { listing, error } = useFiles(projectId);
  const ci = useCi(projectId);

  const recentKey = `plenum:recent:${projectId}`;
  const recent = useStored<string[]>(recentKey, []);
  const treeWidth = useStored("plenum:size:tree", 224);
  const chatWidth = useStored("plenum:size:chat", 384);
  const terminalHeight = useStored("plenum:size:terminal", 224);

  function open(next: string) {
    if (next !== path) {
      if (dirty && !window.confirm("Discard your unsaved changes?")) return;
      setDirty(false);
      setPath(next);
    }
    writeStored(recentKey, remember(readStored<string[]>(recentKey, []), next, MAX_RECENT));
    setView("editor");
    setMobile("editor");
  }

  useShortcut("quickOpen", () => setQuickOpen(true));
  useShortcut("terminal", () => {
    setMobile("terminal");
    requestAnimationFrame(() => terminalInput.current?.focus());
  });

  useEffect(() => {
    const show = () => setMobile("chat");
    const events = [ASK_AI, OPEN_CONVERSATION];
    events.forEach((name) => window.addEventListener(name, show));
    return () => events.forEach((name) => window.removeEventListener(name, show));
  }, []);

  const showPlan = useCallback(() => {
    setView("plan");
    setMobile("editor");
  }, []);

  const showChanges = useCallback(() => {
    setView("changes");
    setMobile("editor");
  }, []);

  const panel = (shown: boolean) => cn("min-h-0 min-w-0 flex-col lg:flex", shown ? "flex" : "hidden");
  const sizes = {
    "--tree": `${treeWidth}px`,
    "--chat": `${chatWidth}px`,
    "--terminal": `${terminalHeight}px`,
  } as CSSProperties;

  return (
    <main className="flex h-dvh w-full flex-col overflow-hidden">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-3 py-2">
        <Link className="text-sm underline" href="/">← Projects</Link>
        <h1 className="min-w-0 truncate font-semibold">{repository}</h1>
        <span className="text-muted-foreground truncate text-sm">{branch}</span>
        <span className="ml-auto" />
        <ShortcutsHelp />
        <ThemeToggle />
        <a className="text-sm underline" href={`/projects/${projectId}/settings#memory`}>Memory</a>
        <a className="text-sm underline" href={`/projects/${projectId}/settings`}>Settings</a>
      </header>
      <nav aria-label="Panels" className="grid grid-cols-5 border-b lg:hidden">
        {MOBILE.map((name) => (
          <button
            key={name} type="button" aria-current={mobile === name || undefined} onClick={() => {
              setMobile(name);
              // The preview is a tab of the editor area, with a button of its own on narrow screens.
              if (name === "preview") setView("preview");
              else if (name === "editor" && view === "preview") setView("editor");
            }}
            className="aria-current:border-foreground border-b-2 border-transparent py-2 text-sm capitalize"
          >
            {name}
          </button>
        ))}
      </nav>
      <div
        style={sizes}
        className="flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-[minmax(8rem,var(--tree))_auto_minmax(0,1fr)_auto_minmax(14rem,var(--chat))] lg:grid-rows-[minmax(0,1fr)]"
      >
        <section aria-label="Files" className={cn(panel(mobile === "files"), "flex-1 gap-2 p-2")}>
          <Button type="button" variant="outline" size="sm" title={SHORTCUTS.quickOpen.label} onClick={() => setQuickOpen(true)}>
            Quick open
          </Button>
          <FileTree listing={listing} error={error} selected={path} onOpen={open} />
        </section>
        <ResizeHandle label="File tree width" axis="x" direction={1} size={treeWidth} min={128} max={480}
          onResize={(size) => writeStored("plenum:size:tree", size)} />
        <div className={cn(panel(mobile === "editor" || mobile === "preview" || mobile === "terminal"), "flex-1")}>
          <section aria-label="Editor" className={cn(panel(mobile === "editor" || mobile === "preview"), "flex-1")}>
            <div
              role="tablist" aria-label="Editor views" className="flex gap-1 overflow-x-auto border-b px-2"
              onKeyDown={(e) => {
                const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
                if (!step) return;
                const next = (VIEWS.indexOf(view) + step + VIEWS.length) % VIEWS.length;
                setView(VIEWS[next]);
                (e.currentTarget.children[next] as HTMLElement).focus();
              }}
            >
              {VIEWS.map((name) => (
                <button
                  key={name} type="button" role="tab" aria-selected={view === name} tabIndex={view === name ? 0 : -1} onClick={() => setView(name)}
                  className="aria-selected:border-foreground border-b-2 border-transparent px-2 py-1 text-sm capitalize"
                >
                  {name === "github" ? "GitHub" : name === "ci" ? "CI" : name}{name === "plan" && hasPlan && " •"}
                </button>
              ))}
            </div>
            <div className={cn("min-h-0 flex-1 flex-col gap-2 p-2", view === "editor" ? "flex" : "hidden")}>
              {recent.length > 0 && (
                <select
                  aria-label="Recent files" value="" onChange={(e) => open(e.target.value)}
                  className="bg-background max-w-full self-start rounded-md border p-1 text-sm"
                >
                  <option value="" disabled>Recent files</option>
                  {recent.filter((p) => !listing || listing.paths.includes(p)).map((p) => <option key={p}>{p}</option>)}
                </select>
              )}
              {path ? (
                <Editor key={path} projectId={projectId} path={path} onDirty={setDirty} />
              ) : (
                <p className="text-muted-foreground text-sm">
                  Pick a file from Files, or press {SHORTCUTS.quickOpen.label} to search.
                </p>
              )}
            </div>
            <div className={cn("min-h-0 flex-1 overflow-auto p-2", view !== "preview" && "hidden")}>
              <Preview projectId={projectId} active={view === "preview"} />
            </div>
            <div className={cn("min-h-0 flex-1 overflow-auto p-2", view !== "plan" && "hidden")}>
              <div ref={setPlanTarget} />
              {!hasPlan && <p className="text-muted-foreground text-sm">No plan is waiting. Turn on Plan mode in the chat to approve a plan before any file changes.</p>}
            </div>
            <div className={cn("min-h-0 flex-1 overflow-auto p-2", view !== "changes" && "hidden")}>
              <Changes projectId={projectId} active={view === "changes"} />
            </div>
            <div className={cn("min-h-0 flex-1 overflow-auto p-2", view !== "github" && "hidden")}>
              <Publish projectId={projectId} active={view === "github"} />
            </div>
            <div className={cn("min-h-0 flex-1 overflow-auto p-2", view !== "ci" && "hidden")}>
              <CiPanel projectId={projectId} failures={ci.failures} />
            </div>
          </section>
          <ResizeHandle label="Terminal height" axis="y" direction={-1} size={terminalHeight} min={96} max={640}
            onResize={(size) => writeStored("plenum:size:terminal", size)} />
          <div className={cn(panel(mobile === "terminal"), "flex-1 p-2 lg:h-(--terminal) lg:flex-none")}>
            <Terminal projectId={projectId} inputRef={terminalInput} />
          </div>
        </div>
        <ResizeHandle label="Chat width" axis="x" direction={-1} size={chatWidth} min={224} max={720}
          onResize={(size) => writeStored("plenum:size:chat", size)} />
        <section aria-label="Chat" className={cn(panel(mobile === "chat"), "flex-1 gap-2 p-2")}>
          <Chat
            projectId={projectId} initialConversations={conversations} linked={linked} hasModels={hasModels}
            planTarget={planTarget} onPlanChange={setHasPlan} onShowPlan={showPlan} onShowChanges={showChanges}
            files={{ paths: listing?.paths, error, recent }} onOpenFile={open}
          />
        </section>
      </div>
      <CiNotice text={ci.notice} onDismiss={ci.dismiss} />
      {quickOpen && <QuickOpen paths={listing?.paths ?? []} onOpen={open} onClose={() => setQuickOpen(false)} />}
    </main>
  );
}
