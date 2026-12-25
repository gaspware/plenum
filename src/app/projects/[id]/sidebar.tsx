"use client";

import { msg } from "@/lib/i18n";
import { useRef, useState, type RefObject } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { useCommands } from "@/lib/ui/commands";
import { SHORTCUTS, useShortcut } from "@/lib/ui/shortcuts";

import type { useTabs } from "./editor-tabs";
import type { useFileActions } from "./file-actions";
import { ImportFolder } from "./import-folder";
import { FileTree, NewButtons, type useFiles } from "./files";
import { SearchPanel, type Place } from "./search";

type Props = {
  projectId: string; scope: string; tabs: ReturnType<typeof useTabs>;
  files: ReturnType<typeof useFiles>;
  actions: ReturnType<typeof useFileActions>;
  onOpen: (path: string) => void;
  onReveal: (path: string, place: Place) => void;
  onQuickOpen: () => void;
  /** The search shortcut was used: bring the sidebar on screen. */
  onSearch: () => void;
};

const VIEWS = [msg("files"), msg("search")] as const;

/** The file tree and the search, one at a time. */
export function Sidebar({ projectId, scope, tabs, files, actions, onOpen, onReveal, onQuickOpen, onSearch }: Props) {
  const tr = useT();
  const [view, setView] = useState<(typeof VIEWS)[number]>("files");
  const input: RefObject<HTMLInputElement | null> = useRef(null);

  function search() {
    setView("search");
    onSearch();
    requestAnimationFrame(() => input.current?.select());
  }
  useShortcut("search", search);
  useCommands(() => [
    { title: tr("Find a file"), keys: SHORTCUTS.quickOpen.label, run: onQuickOpen },
    { title: tr("Search in files"), keys: SHORTCUTS.search.label, run: search },
    { title: tr("New file"), run: () => actions.create("create") },
    { title: tr("New folder"), run: () => actions.create("mkdir") },
  ]);

  return (
    <>
      <div className="flex gap-1">
        {VIEWS.map((name) => (
          <button
            key={name} type="button" aria-pressed={view === name} onClick={() => setView(name)}
            title={name === "search" ? SHORTCUTS.search.label : undefined}
            className="aria-pressed:border-primary font-medium text-muted-foreground aria-pressed:text-foreground grow border-b-2 border-transparent text-sm capitalize"
          >
            {tr(name)}
          </button>
        ))}
      </div>
      <div className={view === "files" ? "flex min-h-0 flex-1 flex-col gap-2" : "hidden"}>
        <div className="grid grid-cols-2 gap-1">
          <Button type="button" variant="outline" size="sm" className="col-span-2" title={SHORTCUTS.quickOpen.label} onClick={onQuickOpen}>
            <T k="Quick open" />
          </Button>
          <NewButtons create={actions.create} />
          <ImportFolder projectId={projectId} scope={scope} />
        </div>
        <FileTree listing={files.listing} error={files.error} selected={tabs.active} onOpen={onOpen} onMenu={actions.onMenu} status={files.status} />
      </div>
      {/* Hidden rather than removed, so the results stay. */}
      <div className={view === "search" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
        <SearchPanel projectId={projectId} scope={scope} tabs={tabs} inputRef={input} onReveal={onReveal} />
      </div>
    </>
  );
}
