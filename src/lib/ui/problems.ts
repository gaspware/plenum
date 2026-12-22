"use client";

/** What the language server reports for the open files, for the problems list. */
import { useSyncExternalStore } from "react";

export type Problem = { line: number; column: number; length: number; severity: "error" | "warning" | "info"; message: string };
export type FileProblems = Record<string, Problem[]>;

const NONE: FileProblems = {};
const checkouts = new Map<string, FileProblems>();
const listeners = new Set<() => void>();

/** `null` forgets a file that is no longer checked. */
export function setProblems(checkout: string, path: string, problems: Problem[] | null) {
  const files = { ...checkouts.get(checkout) };
  if (problems) files[path] = problems;
  else if (path in files) delete files[path];
  else return;
  checkouts.set(checkout, files);
  listeners.forEach((notify) => notify());
}

const subscribe = (notify: () => void) => {
  listeners.add(notify);
  return () => void listeners.delete(notify);
};

export const useProblems = (checkout: string) =>
  useSyncExternalStore(subscribe, () => checkouts.get(checkout) ?? NONE, () => NONE);
