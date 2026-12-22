"use client";

import { useState } from "react";

import type { GitStatus } from "@/lib/files/git";
import { SHORTCUTS, useShortcut } from "@/lib/ui/shortcuts";
import { useStored, writeStored } from "@/lib/ui/stored";
import { closeTab, moveTabs, NO_TABS, openTab, tabLabels, within, type Tabs } from "@/lib/ui/tabs";

import { Editor, type Reveal } from "./editor";
import { GitMark } from "./git-marks";
import type { Place } from "./search";

/**
 * The open files of one checkout, remembered in this browser. Once this window has changed them or
 * holds unsaved edits, another window's tabs no longer replace its own.
 */
export function useTabs(projectId: string, scope: string) {
  const key = `plenum:tabs:${projectId}:${scope}`;
  const stored = useStored<Tabs>(key, NO_TABS);
  const [own, setOwn] = useState<Tabs & { key: string }>();
  const tabs = own?.key === key ? own : stored;
  /** `key:path` of the editors that stay mounted, and of those with unsaved edits. */
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  const [unsaved, setUnsaved] = useState<ReadonlySet<string>>(new Set());

  /** Where an open file should jump to. */
  const [reveal, setReveal] = useState<Reveal & { path: string }>();

  const id = (path: string) => `${key}:${path}`;
  const dirty = (path: string) => unsaved.has(id(path));

  function change(next: Tabs) {
    setSeen((all) => new Set([...all, id(tabs.active), id(next.active)]));
    setOwn({ ...next, key });
    writeStored(key, { paths: next.paths, active: next.active });
  }

  function setDirty(path: string, value: boolean) {
    if (value && own?.key !== key) setOwn({ ...tabs, key });
    setUnsaved((all) => {
      if (all.has(id(path)) === value) return all;
      const next = new Set(all);
      if (value) next.add(id(path));
      else next.delete(id(path));
      return next;
    });
  }

  return {
    ...tabs,
    dirty,
    anyDirty: tabs.paths.some(dirty),
    mounted: tabs.paths.filter((path) => path === tabs.active || seen.has(id(path))),
    setDirty,
    open: (path: string) => change(openTab(tabs, path)),
    reveal,
    openAt(path: string, place: Place) {
      change(openTab(tabs, path));
      setReveal((last) => ({ ...place, path, id: (last?.id ?? 0) + 1 }));
    },
    close(path: string) {
      if (dirty(path) && !window.confirm(`Discard your unsaved changes to ${path}?`)) return;
      setDirty(path, false);
      setSeen((all) => new Set([...all].filter((other) => other !== id(path))));
      change(closeTab(tabs, path));
    },
    /** Whether the file, or a file in the folder, is open with unsaved edits. */
    unsavedIn: (target: string) => tabs.paths.some((path) => within(path, target) && dirty(path)),
    /** After a delete on disk: closes what was open of it, unsaved or not. */
    removed(target: string) {
      const gone = tabs.paths.filter((path) => within(path, target));
      if (!gone.length) return;
      gone.forEach((path) => setDirty(path, false));
      setSeen((all) => new Set([...all].filter((other) => !gone.some((path) => other === id(path)))));
      change(gone.reduce(closeTab, tabs));
    },
    renamed(from: string, to: string) {
      if (tabs.paths.some((path) => within(path, from))) change(moveTabs(tabs, from, to));
    },
    /** Forgets unsaved edits, when their editors are about to go away. */
    discard: () => setUnsaved(new Set()),
  };
}

type Props = {
  projectId: string; scope: string; tabs: ReturnType<typeof useTabs>;
  onAsk?: (message: string) => Promise<boolean>;
  status: GitStatus;
};

export function EditorTabs({ projectId, scope, tabs, onAsk, status }: Props) {
  const { paths, active } = tabs;
  const labels = tabLabels(paths);
  useShortcut("closeTab", () => active && tabs.close(active));

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div
        role="tablist" aria-label="Open files" className="flex shrink-0 overflow-x-auto border-b"
        onKeyDown={(e) => {
          const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
          if (!step) return;
          const next = (paths.indexOf(active) + step + paths.length) % paths.length;
          tabs.open(paths[next]);
          e.currentTarget.querySelectorAll<HTMLElement>("[role=tab]")[next]?.focus();
        }}
      >
        {paths.map((path, i) => (
          <div
            key={path} role="presentation" title={path}
            // Middle click closes, as in most editors.
            onMouseDown={(e) => e.button === 1 && e.preventDefault()}
            onAuxClick={(e) => e.button === 1 && tabs.close(path)}
            className={`flex shrink-0 items-center border-t-2 ${path === active ? "border-t-foreground bg-muted" : "border-t-transparent"}`}
          >
            <button
              type="button" role="tab" aria-selected={path === active} tabIndex={path === active ? 0 : -1}
              ref={path === active ? (el) => el?.scrollIntoView({ block: "nearest", inline: "nearest" }) : undefined}
              onClick={() => tabs.open(path)} className="max-w-56 truncate py-1 pl-3 font-mono text-xs"
            >
              {labels[i]}
              {tabs.dirty(path) && <span aria-label="unsaved"> •</span>}
              {status[path] && <GitMark mark={status[path].mark} />}
            </button>
            <button
              type="button" aria-label={`Close ${path}`} title={`Close (${SHORTCUTS.closeTab.label})`}
              onClick={() => tabs.close(path)}
              className="text-muted-foreground hover:text-foreground min-h-0! min-w-8 px-2 py-1 text-sm"
            >
              ×
            </button>
          </div>
        ))}
      </div>
      {tabs.mounted.map((path) => (
        <div key={`${scope}:${path}`} className={path === active ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
          <Editor
            projectId={projectId} scope={scope} path={path} active={path === active} onAsk={onAsk}
            reveal={tabs.reveal?.path === path ? tabs.reveal : undefined}
            onDirty={(value) => tabs.setDirty(path, value)}
            unsaved={paths.filter(tabs.dirty)} onOpen={tabs.openAt} status={status[path]}
          />
        </div>
      ))}
    </div>
  );
}
