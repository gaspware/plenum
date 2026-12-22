"use client";

import { useSyncExternalStore } from "react";

/** Per-browser settings in localStorage, shared by the components that read them. */
const CHANGED = "plenum:stored";

function read(key: string) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStored(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage is blocked or full; the setting is not remembered.
  }
  window.dispatchEvent(new Event(CHANGED));
}

export function readStored<T>(key: string, fallback: T): T {
  return parse(read(key), fallback);
}

function parse<T>(raw: string | null, fallback: T): T {
  if (raw === null) return fallback;
  try {
    const value = JSON.parse(raw);
    return typeof value === typeof fallback && Array.isArray(value) === Array.isArray(fallback) ? value : fallback;
  } catch {
    return fallback;
  }
}

function subscribe(notify: () => void) {
  window.addEventListener(CHANGED, notify);
  window.addEventListener("storage", notify);
  return () => {
    window.removeEventListener(CHANGED, notify);
    window.removeEventListener("storage", notify);
  };
}

/** The server and the first client render see `fallback`. */
export function useStored<T>(key: string, fallback: T) {
  const raw = useSyncExternalStore(subscribe, () => read(key), () => null);
  return parse(raw, fallback);
}
