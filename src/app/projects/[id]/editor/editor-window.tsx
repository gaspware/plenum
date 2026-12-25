"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";

import { T, useT } from "@/lib/i18n/client";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { askOtherWindow, linkWindows } from "@/lib/files/window-link";
import { FILES_CHANGED } from "@/lib/files/signals";
import { useCommands } from "@/lib/ui/commands";
import { SHORTCUTS, useShortcut } from "@/lib/ui/shortcuts";
import { useStored, writeStored } from "@/lib/ui/stored";
import { cn } from "@/lib/utils";

import { CommandPalette } from "../command-palette";
import { EditorTabs, useTabs } from "../editor-tabs";
import { useFileActions } from "../file-actions";
import { useFiles } from "../files";
import { QuickOpen } from "../quick-open";
import { ResizeHandle } from "../resize-handle";
import { ShortcutsHelp } from "../shortcuts-help";
import { Sidebar } from "../sidebar";
import { Terminal, type TerminalHandle } from "../terminal";

/** What a narrow screen shows, one at a time. */
const PANELS = ["files", "editor", "terminal"] as const;

type Props = { projectId: string; scope: string; repository: string; branch: string };

export function EditorWindow({ projectId, scope, repository, branch }: Props) {
  const tr = useT();
  const files = useFiles(projectId, scope, true);
  const { listing } = files;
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
  useCommands(() => [{ title: tr("Go to the terminal"), keys: SHORTCUTS.terminal.label, run: focusTerminal }]);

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
        <span className="text-muted-foreground truncate font-mono text-xs" title={tr("Branch")}>{branch}</span>
        <span className="ml-auto" />
        <Button
          type="button" variant="ghost" size="sm" className="hidden lg:inline-flex"
          aria-pressed={terminalShown} title={SHORTCUTS.terminal.label}
          onClick={() => writeStored("plenum:popout-terminal", !terminalShown)}
        >
          {terminalShown ? <T k={"Hide terminal"} /> : <T k={"Show terminal"} />}
        </Button>
        <CommandPalette />
        <ShortcutsHelp />
        <ThemeToggle />
      </header>
      <nav aria-label={tr("Panels")} className="grid grid-cols-3 border-b lg:hidden">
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
        <section aria-label={tr("Files")} className={cn(panel("files"), "flex-1 gap-2 p-2 lg:flex lg:w-(--tree) lg:flex-none")}>
          <Sidebar
            projectId={projectId} scope={scope} tabs={tabs} files={files} actions={fileActions}
            onOpen={open} onQuickOpen={() => setQuickOpen(true)} onSearch={() => setNarrow("files")}
            onReveal={(path, place) => {
              tabs.openAt(path, place);
              setNarrow("editor");
            }}
          />
        </section>
        <ResizeHandle label={tr("File tree width")} axis="x" direction={1} size={treeWidth} min={128} max={480}
          onResize={(size) => writeStored("plenum:size:tree", size)} />
        <div className={cn("min-h-0 min-w-0 flex-1 flex-col lg:flex", narrow === "files" ? "hidden" : "flex")}>
          <section aria-label={tr("Editor")} className={cn(panel("editor"), "flex-1 p-2 lg:flex")}>
            {tabs.paths.length ? (
              <EditorTabs
                projectId={projectId} scope={scope} tabs={tabs}
                onAsk={(message) => askOtherWindow(projectId, scope, message)} status={files.status}
              />
            ) : (
              <p className="text-muted-foreground m-auto text-sm">
                <T k="Pick a file from Files<0>, or press {label} to search</0>." v={{ label: SHORTCUTS.quickOpen.label }} c={[<span key="0" className="pointer-coarse:hidden" />]} />
              </p>
            )}
          </section>
          {terminalShown && (
            <ResizeHandle label={tr("Terminal height")} axis="y" direction={-1} size={terminalHeight} min={96} max={640}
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
