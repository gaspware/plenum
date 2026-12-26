"use client";

import { useEffect, useRef } from "react";

/** `code` is the physical key, so Alt combinations work where Alt types another character. */
export const SHORTCUTS = {
  save: { code: "KeyS", key: "s", mod: true, label: "Ctrl/⌘+S" },
  commands: { code: "KeyP", key: "p", mod: true, shift: true, label: "Ctrl/⌘+Shift+P" },
  split: { code: "Backslash", mod: true, label: "Ctrl/⌘+\\" },
  format: { code: "KeyF", alt: true, shift: true, label: "Alt+Shift+F" },
  quickOpen: { code: "KeyP", key: "p", mod: true, label: "Ctrl/⌘+P" },
  stop: { code: "Period", key: ".", mod: true, label: "Ctrl/⌘+." },
  // Browsers keep Ctrl+W for themselves.
  closeTab: { code: "KeyW", alt: true, label: "Alt+W" },
  search: { code: "KeyF", key: "f", mod: true, shift: true, label: "Ctrl/⌘+Shift+F" },
  searchAll: { code: "KeyK", key: "k", mod: true, shift: true, label: "Ctrl/⌘+Shift+K" },
  planMode: { code: "KeyP", alt: true, label: "Alt+P" },
  terminal: { code: "Backquote", ctrl: true, label: "Ctrl+`" },
} as const;

export type Shortcut = keyof typeof SHORTCUTS;

type Keys = Pick<KeyboardEvent, "code" | "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

export function matches(name: Shortcut, event: Keys) {
  const wanted: { code: string; key?: string; mod?: boolean; ctrl?: boolean; alt?: boolean; shift?: boolean } = SHORTCUTS[name];
  if (event.shiftKey !== Boolean(wanted.shift) || event.altKey !== Boolean(wanted.alt)) return false;
  const modifiers = wanted.mod
    ? event.ctrlKey !== event.metaKey
    : event.ctrlKey === Boolean(wanted.ctrl) && !event.metaKey;
  // Letters follow the keyboard layout, except with Alt.
  return modifiers && (wanted.key ? event.key.toLowerCase() === wanted.key : event.code === wanted.code);
}

export function useShortcut(name: Shortcut, handler: () => void) {
  const current = useRef(handler);
  useEffect(() => {
    current.current = handler;
  });
  useEffect(() => {
    const listen = (event: KeyboardEvent) => {
      if (!matches(name, event)) return;
      event.preventDefault();
      if (!event.repeat) current.current();
    };
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, [name]);
}
