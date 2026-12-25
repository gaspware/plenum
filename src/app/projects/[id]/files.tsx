"use client";

import { useEffect, useMemo, useState, type KeyboardEvent, type MouseEvent } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import type { GitStatus } from "@/lib/files/git";
import { FILES_CHANGED } from "@/lib/files/signals";
import { isWorkbookPath, WORKBOOK_NOTICE } from "@/lib/files/vba";
import { problem } from "@/lib/ui/problem";
import { scoped } from "@/lib/ui/scope";

import { GitMark } from "./git-marks";

type Node = Map<string, Node | null>;

function buildTree(paths: string[], folders: string[]) {
  const root: Node = new Map();
  // A trailing slash makes every part of an empty folder's path a folder.
  for (const path of [...paths, ...folders.map((folder) => `${folder}/`)]) {
    const parts = path.split("/");
    let node = root;
    for (const part of parts.slice(0, -1)) {
      let next = node.get(part);
      if (!next) node.set(part, (next = new Map()));
      node = next;
    }
    const name = parts[parts.length - 1];
    if (name && !node.has(name)) node.set(name, null);
  }
  return root;
}

type Listing = { paths: string[]; folders: string[]; truncated: boolean };

export function useFiles(projectId: string, scope: string, ready: boolean) {
  const tr = useT();
  const [listing, setListing] = useState<Listing>();
  const [error, setError] = useState("");
  const [status, setStatus] = useState<GitStatus>({});

  useEffect(() => {
    if (!ready) return;
    const mark = async () => {
      const response = await fetch(scoped(`/api/projects/${projectId}/git`, scope)).catch(() => null);
      if (response?.ok) setStatus(await response.json());
    };
    const load = async () => {
      const response = await fetch(scoped(`/api/projects/${projectId}/files`, scope)).catch(() => null);
      if (!response?.ok) return setError(await problem(response, tr("Could not list the files")));
      setListing(await response.json());
      setError("");
    };
    const refresh = () => {
      void load();
      void mark();
    };
    refresh();
    window.addEventListener(FILES_CHANGED, refresh);
    // Commits made elsewhere change no file.
    window.addEventListener("focus", mark);
    return () => {
      window.removeEventListener(FILES_CHANGED, refresh);
      window.removeEventListener("focus", mark);
    };
  }, [projectId, scope, ready, tr]);

  // Another checkout's files must not show while its own list loads.
  const [shown, setShown] = useState(`${scope}:${ready}`);
  if (shown !== `${scope}:${ready}`) {
    setShown(`${scope}:${ready}`);
    setListing(undefined);
    setError("");
    setStatus({});
  }

  return { listing, error, status };
}

/** A file or folder in the tree; the empty path is the workspace itself. */
export type Entry = { path: string; folder: boolean };

type FileTreeProps = {
  listing?: Listing; error: string; selected?: string; onOpen: (path: string) => void;
  status?: GitStatus;
  /** Asks for the actions on an entry, at a place on screen. */
  onMenu?: (entry: Entry, x: number, y: number) => void;
};

export function FileTree({ listing, error, selected, onOpen, onMenu, status = {} }: FileTreeProps) {
  const tr = useT();
  /** Folders with a change somewhere inside. */
  const changed = useMemo(
    () => new Set(Object.keys(status).flatMap((path) => path.split("/").slice(0, -1).map((_, i, all) => all.slice(0, i + 1).join("/")))),
    [status],
  );
  const tree = useMemo(() => buildTree(listing?.paths ?? [], listing?.folders ?? []), [listing]);
  return (
    <nav
      className="min-h-0 flex-1 overflow-auto text-sm"
      // Right click on empty space acts on the workspace itself.
      onContextMenu={onMenu && ((e) => {
        if (e.defaultPrevented) return;
        e.preventDefault();
        onMenu({ path: "", folder: true }, e.clientX, e.clientY);
      })}
    >
      {error && <p role="alert" className="text-destructive">{tr(error)}</p>}
      {!listing && !error && <p><T k="Loading files…" /></p>}
      {listing?.truncated && <p className="italic"><T k="Too many files; the list is cut off." /></p>}
      {listing?.paths.some(isWorkbookPath) && (
        <p role="alert" className="text-destructive"><T k="This repository holds a workbook. {WORKBOOK_NOTICE}" v={{ WORKBOOK_NOTICE: WORKBOOK_NOTICE }} /></p>
      )}
      <Tree node={tree} prefix="" selected={selected} onOpen={onOpen} onMenu={onMenu} status={status} changed={changed} />
    </nav>
  );
}

export function NewButtons({ create }: { create: (kind: "create" | "mkdir") => void }) {
  const tr = useT();
  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => create("create")} title={tr("New file")}><T k="+ File" /></Button>
      <Button type="button" variant="outline" size="sm" onClick={() => create("mkdir")} title={tr("New folder")}><T k="+ Folder" /></Button>
    </>
  );
}

type TreeProps = Pick<FileTreeProps, "selected" | "onOpen" | "onMenu"> & {
  node: Node; prefix: string; status: GitStatus; changed: Set<string>;
};

/** Right click, the menu key and F2 on the entry, or its button. */
function menuProps(entry: Entry, onMenu: FileTreeProps["onMenu"]) {
  if (!onMenu) return {};
  const at = (element: Element, x?: number, y?: number) => {
    const box = element.getBoundingClientRect();
    onMenu(entry, x || box.left + 16, y || box.bottom);
  };
  return {
    onContextMenu: (e: MouseEvent) => {
      e.preventDefault();
      at(e.currentTarget, e.clientX, e.clientY);
    },
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key !== "F2") return;
      e.preventDefault();
      at(e.currentTarget);
    },
  };
}

function MenuButton({ entry, onMenu }: { entry: Entry; onMenu: FileTreeProps["onMenu"] }) {
  const tr = useT();
  if (!onMenu) return null;
  return (
    <button
      type="button" aria-label={tr("Actions for {path}", { path: entry.path })} aria-haspopup="menu"
      onClick={(e) => {
        const box = e.currentTarget.getBoundingClientRect();
        onMenu(entry, box.left, box.bottom);
      }}
      className="text-muted-foreground hover:text-foreground min-h-0! shrink-0 px-2 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
    >
      ⋯
    </button>
  );
}

function Tree({ node, prefix, selected, onOpen, onMenu, status, changed }: TreeProps) {
  const entries = [...node].sort(([a, x], [b, y]) => Number(!x) - Number(!y) || a.localeCompare(b));
  return (
    <ul className={prefix ? "pl-3" : undefined}>
      {entries.map(([name, child]) => (
        <li key={name}>
          {child ? (
            <Folder
              name={name} node={child} prefix={`${prefix}${name}/`} selected={selected} onOpen={onOpen} onMenu={onMenu}
              status={status} changed={changed}
            />
          ) : (
            <div className="group flex items-center">
              <button
                type="button" onClick={() => onOpen(prefix + name)}
                aria-current={selected === prefix + name || undefined}
                className="aria-current:bg-muted min-w-0 grow truncate rounded px-1 text-left hover:underline"
                {...menuProps({ path: prefix + name, folder: false }, onMenu)}
              >
                {name}
              </button>
              {status[prefix + name] && <GitMark mark={status[prefix + name].mark} />}
              <MenuButton entry={{ path: prefix + name, folder: false }} onMenu={onMenu} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Renders its children only once opened, so large repositories stay responsive. */
function Folder({ name, ...props }: TreeProps & { name: string }) {
  const tr = useT();
  const [opened, setOpened] = useState(false);
  const entry = { path: props.prefix.slice(0, -1), folder: true };
  return (
    <details onToggle={(e) => e.currentTarget.open && setOpened(true)}>
      <summary className="group cursor-pointer px-1" {...menuProps(entry, props.onMenu)}>
        <span className="inline-flex w-[calc(100%-1.25rem)] items-center align-top">
          <span className="min-w-0 grow truncate">{name}/</span>
          {props.changed.has(entry.path) && <span title={tr("Has changes")} className="text-muted-foreground px-1 text-xs">●</span>}
          <MenuButton entry={entry} onMenu={props.onMenu} />
        </span>
      </summary>
      {opened && <Tree {...props} />}
    </details>
  );
}
