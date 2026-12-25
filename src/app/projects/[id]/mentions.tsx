"use client";

/** `@` in the message box suggests project files. */
import { AtSign, FileText, X } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { findMentions, insertMention, removeMentions, typedMention } from "@/lib/ui/file-mentions";
import { findFiles } from "@/lib/ui/lists";

const MAX_SUGGESTIONS = 8;

export type ProjectFiles = { paths?: string[]; error: string; recent: string[] };

type Options = ProjectFiles & {
  input: RefObject<HTMLTextAreaElement | null>;
  draft: string;
  setDraft: (value: string) => void;
};

export function useMentions({ input, draft, setDraft, paths, error, recent }: Options) {
  const tr = useT();
  const id = useId();
  const [caret, setCaret] = useState(0);
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(0);
  /** Where the `@` is that Escape closed the list for. */
  const [dismissed, setDismissed] = useState<number>();
  const nextCaret = useRef<number>(null);

  const typed = focused ? typedMention(draft, caret) : null;
  const open = Boolean(typed) && typed!.start !== dismissed;
  let found: string[] = [];
  if (open && paths) {
    // Before anything is typed, the files opened lately come first.
    const lately = typed!.query ? [] : recent.filter((p) => paths.includes(p));
    found = [...new Set([...lately, ...findFiles(paths, typed!.query, MAX_SUGGESTIONS)])].slice(0, MAX_SUGGESTIONS);
  }
  const current = Math.min(active, found.length - 1);
  const chosen = paths ? [...new Set(findMentions(draft, paths).map((m) => m.path))] : [];

  useLayoutEffect(() => {
    if (nextCaret.current === null) return;
    input.current?.focus();
    input.current?.setSelectionRange(nextCaret.current, nextCaret.current);
    nextCaret.current = null;
  }, [draft, input]);

  function write(text: string, at: number) {
    nextCaret.current = at;
    setCaret(at);
    setDraft(text);
  }

  function choose(path: string) {
    const next = insertMention(draft, typed!.start, caret, path);
    write(next.text, next.caret);
  }

  /** The `@` button, for those who do not know to type it. */
  function start() {
    const at = input.current?.selectionStart ?? draft.length;
    const before = draft.slice(0, at);
    const sign = !before || /\s$/.test(before) ? "@" : " @";
    setDismissed(undefined);
    setFocused(true);
    write(before + sign + draft.slice(at), at + sign.length);
  }

  const track = (element: HTMLTextAreaElement) => {
    const at = element.selectionStart;
    if (at === caret) return;
    setCaret(at);
    setActive(0);
  };

  return {
    start,
    inputProps: {
      role: "combobox",
      "aria-autocomplete": "list" as const,
      "aria-expanded": found.length > 0,
      "aria-controls": found.length ? id : undefined,
      "aria-activedescendant": found.length ? `${id}-${current}` : undefined,
      onChange(event: { currentTarget: HTMLTextAreaElement }) {
        const element = event.currentTarget;
        setDraft(element.value);
        track(element);
        if (!typedMention(element.value, element.selectionStart)) setDismissed(undefined);
      },
      onSelect: (event: { currentTarget: HTMLTextAreaElement }) => track(event.currentTarget),
      onFocus: () => setFocused(true),
      onBlur: () => setFocused(false),
    },
    /** Returns whether the list used the key. */
    onKey(event: KeyboardEvent) {
      if (!open || event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing) return false;
      if (event.key === "Escape") setDismissed(typed!.start);
      else if (!found.length) return false;
      else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        setActive((current + (event.key === "ArrowDown" ? 1 : -1) + found.length) % found.length);
      } else if ((event.key === "Enter" || event.key === "Tab") && !event.shiftKey) choose(found[current]);
      else return false;
      event.preventDefault();
      return true;
    },
    popup: open && (
      <div
        // Keeps the focus, and with it the phone's keyboard, in the message box.
        onPointerDown={(e) => e.preventDefault()}
        className="bg-popover text-popover-foreground absolute inset-x-0 bottom-full z-20 mb-1 overflow-hidden rounded-lg border shadow-lg"
      >
        {found.length ? (
          <ul id={id} role="listbox" aria-label={tr("Project files")} className="max-h-[min(18rem,40dvh)] overflow-auto p-1">
            {found.map((path, i) => (
              <li
                key={path} id={`${id}-${i}`} role="option" aria-selected={i === current} title={path}
                ref={i === current ? (el) => el?.scrollIntoView({ block: "nearest" }) : undefined}
                onPointerMove={() => setActive(i)} onClick={() => choose(path)}
                className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-2 text-sm lg:min-h-8 ${i === current ? "bg-muted" : ""}`}
              >
                <FileText aria-hidden className="text-muted-foreground size-4 shrink-0" />
                <Path path={path} query={typed!.query} />
              </li>
            ))}
          </ul>
        ) : (
          <p role="status" className="text-muted-foreground p-3 text-sm">
            {error || (paths ? <T k={"No files match."} /> : <T k={"Loading files…"} />)}
          </p>
        )}
        {found.length > 0 && (
          <p aria-hidden className="text-muted-foreground hidden border-t px-3 py-1 text-xs lg:block">
            <T k="↑↓ to choose · Enter or Tab to add · Esc to close" />
          </p>
        )}
      </div>
    ),
    chips: chosen.length > 0 && (
      <ul aria-label={tr("Files the agent will read")} className="flex w-full flex-wrap gap-1">
        {chosen.map((path) => (
          <li key={path} title={path} className="bg-muted flex max-w-full items-center rounded-md border pl-2 font-mono text-xs">
            <span className="truncate">{path.slice(path.lastIndexOf("/") + 1)}</span>
            <button
              type="button" aria-label={tr("Remove {path}", { path: path })}
              onClick={() => setDraft(removeMentions(draft, path, paths!))}
              className="focus-visible:ring-ring flex size-9 shrink-0 items-center justify-center rounded-md focus-visible:ring-2 focus-visible:outline-none lg:size-6"
            >
              <X className="size-3.5" />
            </button>
          </li>
        ))}
      </ul>
    ),
  };
}

export function MentionButton({ onClick }: { onClick: () => void }) {
  const tr = useT();
  return (
    <Button type="button" variant="ghost" size="icon" aria-label={tr("Mention a file")} title={tr("Mention a file (or type @)")}
      onPointerDown={(e) => e.preventDefault()} onClick={onClick}>
      <AtSign />
    </Button>
  );
}

/** The file's name first, since a narrow panel cuts off the end. The typed letters stand out. */
function Path({ path, query }: { path: string; query: string }) {
  const slash = path.lastIndexOf("/");
  const name = path.slice(slash + 1);
  const at = query ? name.toLowerCase().indexOf(query.toLowerCase()) : -1;
  return (
    <span className="flex min-w-0 flex-1 items-baseline gap-2">
      <span className="max-w-full shrink-0 truncate font-mono">
        {at < 0 ? name : (
          <>
            {name.slice(0, at)}
            <strong className="font-bold underline">{name.slice(at, at + query.length)}</strong>
            {name.slice(at + query.length)}
          </>
        )}
      </span>
      {slash > 0 && <span className="text-muted-foreground min-w-0 truncate text-xs">{path.slice(0, slash)}</span>}
    </span>
  );
}
