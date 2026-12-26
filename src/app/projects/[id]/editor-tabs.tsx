"use client";

import { useState } from "react";

import { T, useT } from "@/lib/i18n/client";
import type { GitStatus } from "@/lib/files/git";
import { useCommands } from "@/lib/ui/commands";
import { SHORTCUTS, useShortcut } from "@/lib/ui/shortcuts";
import { useStored, writeStored } from "@/lib/ui/stored";
import { closeTab, moveTabs, NO_TABS, openTab, splitTabs, tabLabels, within, type Tabs } from "@/lib/ui/tabs";

import { Editor, type Reveal } from "./editor";
import { GitMark } from "./git-marks";
import { Problems } from "./problems";
import type { Place } from "./search";

/**
 * The open files of one checkout, remembered in this browser. Once this window has changed them or
 * holds unsaved edits, another window's tabs no longer replace its own.
 */
export function useTabs(projectId: string, scope: string) {
  const tr = useT();
  const key = `plenum:tabs:${projectId}:${scope}`;
  const stored = useStored<Tabs>(key, NO_TABS);
  const [own, setOwn] = useState<Tabs & { key: string }>();
  const tabs = own?.key === key ? own : stored;
  const side = tabs.side && tabs.side !== tabs.active && tabs.paths.includes(tabs.side) ? tabs.side : undefined;
  /** `key:path` of the editors that stay mounted, and of those with unsaved edits. */
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  const [unsaved, setUnsaved] = useState<ReadonlySet<string>>(new Set());

  /** Where an open file should jump to. */
  const [reveal, setReveal] = useState<Reveal & { path: string }>();

  const id = (path: string) => `${key}:${path}`;
  const dirty = (path: string) => unsaved.has(id(path));

  function change(next: Tabs) {
    const shown = [tabs.active, side, next.active, next.side].filter((path) => path !== undefined);
    setSeen((all) => new Set([...all, ...shown.map(id)]));
    setOwn({ ...next, key });
    writeStored(key, { paths: next.paths, active: next.active, side: next.side, right: next.right });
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
    side,
    split: () => change(splitTabs({ ...tabs, side })),
    dirty,
    anyDirty: tabs.paths.some(dirty),
    mounted: tabs.paths.filter((path) => path === tabs.active || path === side || seen.has(id(path))),
    setDirty,
    open: (path: string) => change(openTab({ ...tabs, side }, path)),
    reveal,
    openAt(path: string, place: Place) {
      change(openTab({ ...tabs, side }, path));
      setReveal((last) => ({ ...place, path, id: (last?.id ?? 0) + 1 }));
    },
    close(path: string) {
      if (dirty(path) && !window.confirm(tr("Discard your unsaved changes to {path}?", { path: path }))) return;
      setDirty(path, false);
      setSeen((all) => new Set([...all].filter((other) => other !== id(path))));
      change(closeTab({ ...tabs, side }, path));
    },
    /** Whether the file, or a file in the folder, is open with unsaved edits. */
    unsavedIn: (target: string) => tabs.paths.some((path) => within(path, target) && dirty(path)),
    /** After a delete on disk: closes what was open of it, unsaved or not. */
    removed(target: string) {
      const gone = tabs.paths.filter((path) => within(path, target));
      if (!gone.length) return;
      gone.forEach((path) => setDirty(path, false));
      setSeen((all) => new Set([...all].filter((other) => !gone.some((path) => other === id(path)))));
      change(gone.reduce(closeTab, { ...tabs, side }));
    },
    renamed(from: string, to: string) {
      if (tabs.paths.some((path) => within(path, from))) change(moveTabs({ ...tabs, side }, from, to));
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
  const tr = useT();
  const { paths, active, side } = tabs;
  const labels = tabLabels(paths);
  useShortcut("closeTab", () => active && tabs.close(active));
  useShortcut("split", () => tabs.split());
  const step = (by: number) => tabs.open(paths[(paths.indexOf(active) + by + paths.length) % paths.length]);
  useCommands(() => [
    ...(paths.length > 1 ? [
      { title: side ? tr("Close the split") : tr("Split the editor"), keys: SHORTCUTS.split.label, run: tabs.split },
      { title: tr("Next file"), run: () => step(1) },
      { title: tr("Previous file"), run: () => step(-1) },
    ] : []),
    ...(side ? [{ title: tr("Focus the other side"), run: () => tabs.open(side) }] : []),
    { title: tr("Close the file"), keys: SHORTCUTS.closeTab.label, run: () => tabs.close(active) },
  ]);
  /** Which pane a mounted file is in; the others are hidden. */
  const pane = (path: string) => {
    if (path === active) return side && tabs.right ? "order-2" : "order-1";
    if (path === side) return tabs.right ? "order-1" : "order-2";
  };

  return (
    <div className="@container flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex shrink-0 items-end border-b">
      <div
        role="tablist" aria-label={tr("Open files")} className="flex min-w-0 grow overflow-x-auto"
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
            className={`flex shrink-0 items-center border-t-2 ${
              path === active ? "border-t-foreground bg-muted" : path === side ? "border-t-muted-foreground" : "border-t-transparent"
            }`}
          >
            <button
              type="button" role="tab" aria-selected={path === active} tabIndex={path === active ? 0 : -1}
              ref={path === active ? (el) => el?.scrollIntoView({ block: "nearest", inline: "nearest" }) : undefined}
              onClick={() => tabs.open(path)} className="max-w-56 truncate py-1 pl-3 font-mono text-xs"
            >
              {labels[i]}
              {tabs.dirty(path) && <span aria-label={tr("unsaved")}> •</span>}
              {status[path] && <GitMark mark={status[path].mark} />}
            </button>
            <button
              type="button" aria-label={tr("Close {path}", { path: path })} title={tr("Close ({label})", { label: SHORTCUTS.closeTab.label })}
              onClick={() => tabs.close(path)}
              className="text-muted-foreground hover:text-foreground min-h-0! min-w-8 px-2 py-1 text-sm"
            >
              ×
            </button>
          </div>
        ))}
      </div>
      {paths.length > 1 && (
        <button
          type="button" aria-pressed={Boolean(side)} title={tr("{a0} ({a1})", { a0: side ? tr("Close the split") : "Split", a1: SHORTCUTS.split.label })}
          onClick={tabs.split} className="aria-pressed:bg-muted min-h-0! shrink-0 rounded px-2 py-1 text-xs"
        >
          <T k="Split" />
        </button>
      )}
      </div>
      <div className={`flex min-h-0 flex-1 flex-col gap-2 ${side ? "@2xl:flex-row" : ""}`}>
      {tabs.mounted.map((path) => (
        <div
          key={`${scope}:${path}`}
          role={pane(path) && side ? "group" : undefined}
          aria-label={pane(path) && side ? tr("{a0} side", { a0: pane(path) === "order-1" ? "Left" : "Right" }) : undefined}
          // Working in the other pane makes its file the active one.
          onPointerDownCapture={() => path === side && tabs.open(path)}
          onFocusCapture={() => path === side && tabs.open(path)}
          className={pane(path) ? `flex min-h-0 min-w-0 flex-1 flex-col ${pane(path)} ${
            side ? `border-t-2 pt-1 ${path === active ? "border-t-foreground" : "border-t-transparent"}` : ""
          }` : "hidden"}
        >
          <Editor
            projectId={projectId} scope={scope} path={path} active={Boolean(pane(path))} focused={path === active} onAsk={onAsk}
            reveal={tabs.reveal?.path === path ? tabs.reveal : undefined}
            onDirty={(value) => tabs.setDirty(path, value)}
            unsaved={paths.filter(tabs.dirty)} onOpen={tabs.openAt} status={status[path]}
          />
        </div>
      ))}
      </div>
      <Problems checkout={`${projectId}:${scope}`} onOpen={tabs.openAt} />
    </div>
  );
}
