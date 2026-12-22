"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";

import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { askOtherWindow, linkWindows } from "@/lib/files/window-link";
import { FILES_CHANGED } from "@/lib/files/signals";
import { SHORTCUTS, useShortcut } from "@/lib/ui/shortcuts";
import { useStored, writeStored } from "@/lib/ui/stored";
import { cn } from "@/lib/utils";

import { EditorTabs, useTabs } from "../editor-tabs";
import { useFileActions } from "../file-actions";
import { FileTree, NewButtons, useFiles } from "../files";
import { QuickOpen } from "../quick-open";
import { ResizeHandle } from "../resize-handle";
import { ShortcutsHelp } from "../shortcuts-help";
import { Terminal, type TerminalHandle } from "../terminal";

/** What a narrow screen shows, one at a time. */
const PANELS = ["files", "editor", "terminal"] as const;

type Props = { projectId: string; scope: string; repository: string; branch: string };

export function EditorWindow({ projectId, scope, repository, branch }: Props) {
  const { listing, error } = useFiles(projectId, scope, true);
  const tabs = useTabs(projectId, scope);
  const [narrow, setNarrow] = useState<(typeof PANELS)[number]>("editor");
  const [quickOpen, setQuickOpen] = useState(false);
  const terminalInput = useRef<TerminalHandle>(null);
  const treeWidth = useStored("plenum:size:tree", 224);
  const terminalHeight = useStored("plenum:size:popout-terminal", 200);
  const terminalShown = useStored("plenum:popout-terminal", true);

  function open(path: string) {
    tabs.open(path);
    setNarrow("editor");
  }

  function focusTerminal() {
    writeStored("plenum:popout-terminal", true);
    setNarrow("terminal");
    requestAnimationFrame(() => terminalInput.current?.focus());
  }

  const fileActions = useFileActions({ projectId, scope, tabs, onOpen: open });

  useShortcut("quickOpen", () => setQuickOpen(true));
  useShortcut("terminal", focusTerminal);

  useEffect(() => linkWindows(projectId), [projectId]);

  // Without a workspace window open nothing reports changes, so look again on return.
  useEffect(() => {
    const look = () => window.dispatchEvent(new Event(FILES_CHANGED));
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, []);

  const panel = (name: (typeof PANELS)[number]) => cn("min-h-0 min-w-0 flex-col", narrow === name ? "flex" : "hidden");
  const sizes = { "--tree": `${treeWidth}px`, "--terminal": `${terminalHeight}px` } as CSSProperties;

  return (
    <main className="flex h-dvh w-full flex-col overflow-hidden">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-3 py-1.5">
        <h1 className="min-w-0 truncate text-sm font-semibold">{repository}</h1>
        <span className="text-muted-foreground truncate font-mono text-xs" title="Branch">{branch}</span>
        <span className="ml-auto" />
        <Button
          type="button" variant="ghost" size="sm" className="hidden lg:inline-flex"
          aria-pressed={terminalShown} title={SHORTCUTS.terminal.label}
          onClick={() => writeStored("plenum:popout-terminal", !terminalShown)}
        >
          {terminalShown ? "Hide terminal" : "Show terminal"}
        </Button>
        <ShortcutsHelp />
        <ThemeToggle />
      </header>
      <nav aria-label="Panels" className="grid grid-cols-3 border-b lg:hidden">
        {PANELS.map((name) => (
          <button
            key={name} type="button" aria-current={narrow === name || undefined} onClick={() => setNarrow(name)}
            className="aria-current:border-foreground border-b-2 border-transparent py-2 text-sm capitalize"
          >
            {name}
          </button>
        ))}
      </nav>
      <div style={sizes} className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <section aria-label="Files" className={cn(panel("files"), "flex-1 gap-2 p-2 lg:flex lg:w-(--tree) lg:flex-none")}>
          <div className="grid grid-cols-2 gap-1">
            <Button type="button" variant="outline" size="sm" className="col-span-2" title={SHORTCUTS.quickOpen.label} onClick={() => setQuickOpen(true)}>
              Quick open
            </Button>
            <NewButtons create={fileActions.create} />
          </div>
          <FileTree listing={listing} error={error} selected={tabs.active} onOpen={open} onMenu={fileActions.onMenu} />
        </section>
        <ResizeHandle label="File tree width" axis="x" direction={1} size={treeWidth} min={128} max={480}
          onResize={(size) => writeStored("plenum:size:tree", size)} />
        <div className={cn("min-h-0 min-w-0 flex-1 flex-col lg:flex", narrow === "files" ? "hidden" : "flex")}>
          <section aria-label="Editor" className={cn(panel("editor"), "flex-1 p-2 lg:flex")}>
            {tabs.paths.length ? (
              <EditorTabs
                projectId={projectId} scope={scope} tabs={tabs}
                onAsk={(message) => askOtherWindow(projectId, scope, message)}
              />
            ) : (
              <p className="text-muted-foreground m-auto text-sm">
                Pick a file from Files, or press {SHORTCUTS.quickOpen.label} to search.
              </p>
            )}
          </section>
          {terminalShown && (
            <ResizeHandle label="Terminal height" axis="y" direction={-1} size={terminalHeight} min={96} max={640}
              onResize={(size) => writeStored("plenum:size:popout-terminal", size)} />
          )}
          {/* Hidden rather than removed, so its output stays. */}
          <div className={cn(panel("terminal"), "flex-1 p-2 lg:h-(--terminal) lg:flex-none", terminalShown ? "lg:flex" : "lg:hidden")}>
            <Terminal projectId={projectId} scope={scope} inputRef={terminalInput} />
          </div>
        </div>
      </div>
      {fileActions.elements}
      {quickOpen && <QuickOpen paths={listing?.paths ?? []} onOpen={open} onClose={() => setQuickOpen(false)} />}
    </main>
  );
}
