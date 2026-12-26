"use client";

import { Search } from "lucide-react";
import { useEffect, useState } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import type { ChatHit } from "@/lib/runs/conversations";

/** Finds text in every task's chat. */
export function ChatSearch({ projectId, onSelect }: { projectId: string; onSelect: (id: string) => void }) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ query: string; hits: ChatHit[] | null }>();
  const wanted = query.trim();

  useEffect(() => {
    if (!open || wanted.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const response = await fetch(`/api/projects/${projectId}/chats?q=${encodeURIComponent(wanted)}`, { signal: controller.signal })
        .catch(() => null);
      if (controller.signal.aborted) return;
      setFound({ query: wanted, hits: response?.ok ? await response.json() : null });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [projectId, open, wanted]);

  const hits = found?.query === wanted ? found.hits : undefined;

  return (
    <div
      className="shrink-0"
      onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
    >
      <Button
        type="button" size="sm" variant="ghost" aria-label={tr("Search chats")} title={tr("Search chats")} aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Search aria-hidden />
      </Button>
      {open && (
        <div className="bg-popover text-popover-foreground absolute inset-x-2 top-full z-30 mt-1 rounded-lg border p-2 shadow-lg sm:left-auto sm:w-96">
          <input
            type="search" autoFocus aria-label={tr("Search chats")} placeholder={tr("Search all chats")}
            value={query} onChange={(e) => setQuery(e.target.value)} className="w-full rounded-md border p-2 text-sm"
          />
          {wanted.length >= 2 && (
            <p role="status" className="text-muted-foreground px-1 pt-2 text-xs">
              {hits === undefined ? <T k={"Searching…"} /> : hits === null ? <T k={"The search failed. Try again."} /> : !hits.length && <T k={"No matches."} />}
            </p>
          )}
          <ul className="max-h-[60dvh] overflow-auto">
            {hits?.map((hit) => (
              <li key={hit.id}>
                <button
                  type="button" className="hover:bg-muted w-full rounded-md px-2 py-1.5 text-left"
                  onClick={() => { onSelect(hit.id); setOpen(false); }}
                >
                  <span className="block truncate text-sm font-medium">{hit.title}</span>
                  {hit.snippet && <span className="text-muted-foreground block text-xs break-words">{hit.snippet}</span>}
                </button>
              </li>
            ))}
          </ul>
          <a className="text-muted-foreground block px-1 pt-2 text-xs underline" href={`/search?q=${encodeURIComponent(wanted)}`}>
            <T k="Search all projects" />
          </a>
        </div>
      )}
    </div>
  );
}
