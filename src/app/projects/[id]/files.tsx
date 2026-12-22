"use client";

import { useEffect, useMemo, useState } from "react";

import { FILES_CHANGED } from "@/lib/files/signals";

import { Editor } from "./editor";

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

export function FileBrowser({ projectId }: { projectId: string }) {
  const [listing, setListing] = useState<{ paths: string[]; truncated: boolean }>();
  const [error, setError] = useState("");
  const [path, setPath] = useState<string>();
  const [dirty, setDirty] = useState(false);
  const tree = useMemo(() => buildTree(listing?.paths ?? []), [listing]);

  useEffect(() => {
    const load = async () => {
      const response = await fetch(`/api/projects/${projectId}/files`).catch(() => null);
      if (!response?.ok) return setError((await response?.text()) || "Could not list the files.");
      setListing(await response.json());
      setError("");
    };
    void load();
    window.addEventListener(FILES_CHANGED, load);
    return () => window.removeEventListener(FILES_CHANGED, load);
  }, [projectId]);

  function open(next: string) {
    if (next === path || (dirty && !window.confirm("Discard your unsaved changes?"))) return;
    setDirty(false);
    setPath(next);
  }

  return (
    <section aria-label="Files" className="flex min-w-0 flex-col gap-2 md:flex-row">
      <nav className="max-h-[70vh] shrink-0 overflow-auto text-sm md:w-52">
        {error && <p role="alert" className="text-destructive">{error}</p>}
        {!listing && !error && <p>Loading files…</p>}
        {listing?.truncated && <p className="italic">Too many files; the list is cut off.</p>}
        <Tree node={tree} prefix="" selected={path} onOpen={open} />
      </nav>
      <div className="min-w-0 grow">
        {path ? (
          <Editor key={path} projectId={projectId} path={path} onDirty={setDirty} />
        ) : (
          <p className="text-muted-foreground text-sm">Select a file to open it.</p>
        )}
      </div>
    </section>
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
