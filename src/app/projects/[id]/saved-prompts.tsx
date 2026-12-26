"use client";

/** `/` at the start of the message box suggests commands and saved prompts. */
import { useEffect, useState, type KeyboardEvent } from "react";

import { T, useT } from "@/lib/i18n/client";
import { COMMANDS } from "@/lib/commands";
import { typedPrompt, type Prompt } from "@/lib/prompts/rules";

export function useSavedPrompts({ draft, setDraft }: { draft: string; setDraft: (value: string) => void }) {
  const tr = useT();
  const query = typedPrompt(draft);
  const open = query !== null;
  const [prompts, setPrompts] = useState<Prompt[]>();
  const [active, setActive] = useState(0);
  /** The draft that Escape closed the list for. */
  const [dismissed, setDismissed] = useState<string>();

  // Asked again each time the list opens, so that a new prompt shows.
  useEffect(() => {
    if (!open) return;
    void fetch("/api/settings/prompts").then(async (r) => r.ok && setPrompts(await r.json())).catch(() => {});
  }, [open]);

  const commands = Object.entries(COMMANDS).map(([name, { description }]) => ({ id: `/${name}`, name, text: description }));
  const shown = open && dismissed !== draft
    ? [...commands, ...(prompts ?? []).filter((p) => !(p.name in COMMANDS))].filter((p) => p.name.includes(query))
    : undefined;
  const current = Math.min(active, (shown?.length ?? 0) - 1);
  const choose = (prompt: { name: string; text: string }) =>
    setDraft(prompt.name in COMMANDS ? `/${prompt.name} ` : prompt.text);

  return {
    /** Returns whether the list used the key. */
    onKey(event: KeyboardEvent) {
      if (!shown || event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing) return false;
      if (event.key === "Escape") setDismissed(draft);
      else if (!shown.length) return false;
      else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        setActive((current + (event.key === "ArrowDown" ? 1 : -1) + shown.length) % shown.length);
      } else if ((event.key === "Enter" || event.key === "Tab") && !event.shiftKey) choose(shown[current]);
      else return false;
      event.preventDefault();
      return true;
    },
    popup: shown && (
      <div
        // Keeps the focus in the message box.
        onPointerDown={(e) => e.preventDefault()}
        className="bg-popover text-popover-foreground absolute inset-x-0 bottom-full z-20 mb-1 overflow-hidden rounded-lg border shadow-lg"
      >
        {shown.length ? (
          <ul role="listbox" aria-label={tr("Commands and saved prompts")} className="max-h-[min(18rem,40dvh)] overflow-auto p-1">
            {shown.map((prompt, i) => (
              <li
                key={prompt.id} role="option" aria-selected={i === current} onPointerMove={() => setActive(i)}
                onClick={() => choose(prompt)}
                className={`flex min-h-11 cursor-pointer items-baseline gap-2 rounded-md px-2 py-1.5 text-sm lg:min-h-8 ${i === current ? "bg-muted" : ""}`}
              >
                <span className="shrink-0 font-mono">/{prompt.name}</span>
                <span className="text-muted-foreground truncate text-xs">{prompt.text}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p role="status" className="text-muted-foreground p-3 text-sm">
            <T k="No command or saved prompt matches. <0>Manage prompts</0>" c={[<a key="0" className="underline" href="/settings#prompts" target="_blank" />]} />
          </p>
        )}
      </div>
    ),
  };
}
