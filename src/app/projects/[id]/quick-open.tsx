"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import { useT } from "@/lib/i18n/client";
import { findFiles } from "@/lib/ui/lists";

type Props = {
  paths: string[]; onOpen: (path: string) => void; onClose: () => void;
  /** For lists of other things than files. */
  label?: string; placeholder?: string; empty?: string; hint?: (item: string) => string | undefined;
};

export function QuickOpen({
  paths, onOpen, onClose, hint,
  label, placeholder, empty,
}: Props) {
  const tr = useT();
  label ??= tr("Quick open");
  placeholder ??= tr("File name");
  empty ??= tr("No files match.");
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  // Other lists than files keep their own order until something is typed.
  const found = hint && !query.trim() ? paths : findFiles(paths, query);

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);
  useEffect(() => {
    dialog.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const choose = (path: string) => {
    onClose();
    onOpen(path);
  };

  function key(event: KeyboardEvent) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = active + (event.key === "ArrowDown" ? 1 : -1);
      setActive((next + found.length) % Math.max(found.length, 1));
    } else if (event.key === "Enter" && found[active]) {
      event.preventDefault();
      choose(found[active]);
    }
  }

  return (
    <dialog
      ref={dialog} onClose={onClose} aria-label={label}
      className="bg-popover text-popover-foreground mx-auto mt-[10vh] w-[min(36rem,92vw)] rounded-lg border p-2 backdrop:bg-black/40"
    >
      <input
        autoFocus aria-label={placeholder} placeholder={placeholder} value={query} onKeyDown={key}
        onChange={(e) => { setQuery(e.target.value); setActive(0); }}
        autoComplete="off" spellCheck={false} className="w-full rounded-md border p-2"
      />
      <ul role="listbox" className="mt-2 max-h-[50vh] overflow-auto text-sm">
        {found.map((path, i) => (
          <li key={path} role="option" aria-selected={i === active}>
            <button
              type="button" onClick={() => choose(path)}
              className={`flex w-full justify-between gap-4 rounded px-2 py-1 text-left ${hint ? "" : "font-mono"} ${i === active ? "bg-muted" : ""}`}
            >
              <span className="truncate">{path}</span>
              {hint?.(path) && <span className="text-muted-foreground shrink-0 font-mono text-xs">{hint(path)}</span>}
            </button>
          </li>
        ))}
      </ul>
      {!found.length && <p className="p-2 text-sm">{empty}</p>}
    </dialog>
  );
}
