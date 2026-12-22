"use client";

import { useEffect, useMemo, useState } from "react";

import { FILES_CHANGED } from "@/lib/files/signals";
import { problem } from "@/lib/ui/problem";
import { scoped } from "@/lib/ui/scope";

type Node = Map<string, Node | null>;

function buildTree(paths: string[]) {
  const root: Node = new Map();
  for (const path of paths) {
    const parts = path.split("/");
    let node = root;
    for (const part of parts.slice(0, -1)) {
      let next = node.get(part);
      if (!next) node.set(part, (next = new Map()));
      node = next;
    }
    const name = parts[parts.length - 1];
    if (!node.has(name)) node.set(name, null);
  }
  return root;
}

type Listing = { paths: string[]; truncated: boolean };

export function useFiles(projectId: string, scope: string, ready: boolean) {
  const [listing, setListing] = useState<Listing>();
  const [error, setError] = useState("");

  useEffect(() => {
    if (!ready) return;
    const load = async () => {
      const response = await fetch(scoped(`/api/projects/${projectId}/files`, scope)).catch(() => null);
      if (!response?.ok) return setError(await problem(response, "Could not list the files"));
      setListing(await response.json());
      setError("");
    };
    void load();
    window.addEventListener(FILES_CHANGED, load);
    return () => window.removeEventListener(FILES_CHANGED, load);
  }, [projectId, scope, ready]);

  // Another checkout's files must not show while its own list loads.
  const [shown, setShown] = useState(`${scope}:${ready}`);
  if (shown !== `${scope}:${ready}`) {
    setShown(`${scope}:${ready}`);
    setListing(undefined);
    setError("");
  }

  return { listing, error };
}

type FileTreeProps = { listing?: Listing; error: string; selected?: string; onOpen: (path: string) => void };

export function FileTree({ listing, error, selected, onOpen }: FileTreeProps) {
  const tree = useMemo(() => buildTree(listing?.paths ?? []), [listing]);
  return (
    <nav className="min-h-0 flex-1 overflow-auto text-sm">
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {!listing && !error && <p>Loading files…</p>}
      {listing?.truncated && <p className="italic">Too many files; the list is cut off.</p>}
      <Tree node={tree} prefix="" selected={selected} onOpen={onOpen} />
    </nav>
  );
}

type TreeProps = { node: Node; prefix: string; selected?: string; onOpen: (path: string) => void };

function Tree({ node, prefix, selected, onOpen }: TreeProps) {
  const entries = [...node].sort(([a, x], [b, y]) => Number(!x) - Number(!y) || a.localeCompare(b));
  return (
    <ul className={prefix ? "pl-3" : undefined}>
      {entries.map(([name, child]) => (
        <li key={name}>
          {child ? (
            <Folder name={name} node={child} prefix={`${prefix}${name}/`} selected={selected} onOpen={onOpen} />
          ) : (
            <button
              type="button" onClick={() => onOpen(prefix + name)}
              aria-current={selected === prefix + name || undefined}
              className="aria-current:bg-muted w-full truncate rounded px-1 text-left hover:underline"
            >
              {name}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Renders its children only once opened, so large repositories stay responsive. */
function Folder({ name, ...props }: TreeProps & { name: string }) {
  const [opened, setOpened] = useState(false);
  return (
    <details onToggle={(e) => e.currentTarget.open && setOpened(true)}>
      <summary className="cursor-pointer truncate px-1">{name}/</summary>
      {opened && <Tree {...props} />}
    </details>
  );
}
