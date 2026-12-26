"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";

import { msg } from "@/lib/i18n";
import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { FILES_CHANGED } from "@/lib/files/signals";
import { problem } from "@/lib/ui/problem";
import { scoped } from "@/lib/ui/scope";

import type { useTabs } from "./editor-tabs";
import type { Entry } from "./files";

type Kind = "create" | "mkdir" | "rename" | "delete";

type Props = {
  projectId: string; scope: string; tabs: ReturnType<typeof useTabs>;
  /** Shows a new file in the editor. */
  onOpen: (path: string) => void;
};

/** The file tree's menu and dialog. Render `elements` once, anywhere in the window. */
export function useFileActions({ projectId, scope, tabs, onOpen }: Props) {
  const tr = useT();
  const [menu, setMenu] = useState<{ entry: Entry; x: number; y: number }>();
  const [asked, setAsked] = useState<{ kind: Kind; entry: Entry }>();
  const close = () => setAsked(undefined);

  function start(kind: Kind, entry: Entry) {
    setMenu(undefined);
    setAsked({ kind, entry });
  }

  /** Does it, or returns why not. */
  async function apply(kind: Kind, path: string, to?: string) {
    // Unsaved edits would be lost when the tab follows the new name.
    if (kind === "rename" && tabs.unsavedIn(path)) return tr("Save your changes there first.");
    const response = await fetch(scoped(`/api/projects/${projectId}/files`, scope), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ op: kind, path, to }),
    }).catch(() => null);
    if (!response?.ok) return problem(response, tr("Could not change the file"));
    if (kind === "delete") tabs.removed(path);
    if (kind === "rename") tabs.renamed(path, to!);
    window.dispatchEvent(new Event(FILES_CHANGED));
    if (kind === "create") onOpen(path);
    return "";
  }

  return {
    onMenu: (entry: Entry, x: number, y: number) => setMenu({ entry, x, y }),
    /** For the buttons above the tree. */
    create: (kind: "create" | "mkdir") => start(kind, { path: "", folder: true }),
    elements: (
      <>
        {menu && <Menu {...menu} onPick={(kind) => start(kind, menu.entry)} onClose={() => setMenu(undefined)} />}
        {asked && <Ask {...asked} unsaved={tabs.unsavedIn(asked.entry.path)} apply={apply} onClose={close} />}
      </>
    ),
  };
}

type MenuProps = { entry: Entry; x: number; y: number; onPick: (kind: Kind) => void; onClose: () => void };

function Menu({ entry, x, y, onPick, onClose }: MenuProps) {
  const tr = useT();
  const list = useRef<HTMLDivElement>(null);
  const items = () => [...(list.current?.querySelectorAll("button") ?? [])];

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const element = list.current!;
    // Kept inside the window.
    const box = element.getBoundingClientRect();
    element.style.left = `${Math.max(4, Math.min(x, window.innerWidth - box.width - 4))}px`;
    element.style.top = `${Math.max(4, Math.min(y, window.innerHeight - box.height - 4))}px`;
    element.querySelector("button")?.focus();
    return () => before?.focus();
  }, [x, y]);

  function key(event: KeyboardEvent) {
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step) {
      event.preventDefault();
      all[(at + step + all.length) % all.length]?.focus();
    } else if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      onClose();
    }
  }

  const item = (label: string, action: () => void) => (
    <button type="button" role="menuitem" onClick={action} className="hover:bg-muted focus:bg-muted block w-full rounded px-3 py-1.5 text-left">
      {label}
    </button>
  );

  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} onContextMenu={(e) => { e.preventDefault(); onClose(); }} />
      <div
        ref={list} role="menu" aria-label={entry.path || tr("Workspace")} onKeyDown={key} style={{ left: x, top: y }}
        className="bg-popover text-popover-foreground fixed z-50 min-w-44 rounded-md border p-1 text-sm shadow-lg"
      >
        {entry.folder && item(tr("New file"), () => onPick("create"))}
        {entry.folder && item(tr("New folder"), () => onPick("mkdir"))}
        {entry.path && item(tr("Rename or move"), () => onPick("rename"))}
        {entry.path && item(tr("Copy path"), () => {
          void navigator.clipboard.writeText(entry.path).catch(() => {});
          onClose();
        })}
        {entry.path && item(tr("Delete"), () => onPick("delete"))}
      </div>
    </>
  );
}

const TITLES: Record<Kind, string> = {
  create: msg("New file"), mkdir: msg("New folder"), rename: msg("Rename or move"), delete: msg("Delete"),
};

type AskProps = {
  kind: Kind; entry: Entry; unsaved: boolean;
  apply: (kind: Kind, path: string, to?: string) => Promise<string>;
  onClose: () => void;
};

/** Asks for a name, or to confirm a delete. */
function Ask({ kind, entry, unsaved, apply, onClose }: AskProps) {
  const tr = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const start = kind === "rename" ? entry.path : entry.path && `${entry.path}/`;
  const [name, setName] = useState(start);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    dialog.current?.showModal();
    // Selects the file name without its folder and ending, the part usually retyped.
    const from = start.lastIndexOf("/") + 1;
    const dot = start.lastIndexOf(".");
    input.current?.focus();
    input.current?.setSelectionRange(kind === "rename" ? from : start.length, kind === "rename" && dot > from ? dot : start.length);
  }, [kind, start]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const typed = name.trim().replace(/\/+$/, "");
    if (kind !== "delete" && !typed) return setError(tr("Type a name."));
    if (kind === "rename" && typed === entry.path) return onClose();
    setBusy(true);
    const failure = kind === "delete"
      ? await apply(kind, entry.path)
      : kind === "rename" ? await apply(kind, entry.path, typed) : await apply(kind, typed);
    setBusy(false);
    if (failure) setError(failure);
    else onClose();
  }

  return (
    <dialog
      ref={dialog} onClose={onClose} aria-label={tr(TITLES[kind])}
      className="bg-popover text-popover-foreground m-auto w-[min(28rem,92vw)] rounded-lg border p-4 backdrop:bg-black/40"
    >
      <form onSubmit={submit} className="flex flex-col gap-3 text-sm">
        <h2 className="font-semibold">{tr(TITLES[kind])}</h2>
        {kind === "delete" ? (
          <p className="break-words">
            <T k="Delete <0>{path}</0>{a1}?{a2}" v={{ path: entry.path, a1: entry.folder && tr(" and everything in it"), a2: unsaved && tr(" Its unsaved changes are lost too.") }} c={[<span key="0" className="font-mono" />]} />
          </p>
        ) : (
          <input
            ref={input} aria-label={tr("Path")} value={name} onChange={(e) => { setName(e.target.value); setError(""); }}
            autoComplete="off" autoCapitalize="off" spellCheck={false} className="w-full rounded-md border p-2 font-mono"
          />
        )}
        {error && <p role="alert" className="text-destructive">{tr(error)}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}><T k="Cancel" /></Button>
          <Button type="submit" variant={kind === "delete" ? "destructive" : "default"} disabled={busy} autoFocus={kind === "delete"}>
            {kind === "delete" ? <T k={"Delete"} /> : kind === "rename" ? <T k={"Rename"} /> : <T k={"Create"} />}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
