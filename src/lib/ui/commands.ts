"use client";

/** What the command palette offers: whatever the components on screen register. */
import { useEffect, useRef } from "react";

export type Command = { title: string; keys?: string; run: () => void };

const providers = new Set<{ current: () => Command[] }>();

export function useCommands(list: () => Command[]) {
  const current = useRef(list);
  useEffect(() => {
    current.current = list;
  });
  useEffect(() => {
    providers.add(current);
    return () => void providers.delete(current);
  }, []);
}

export const allCommands = () => [...providers].flatMap((provider) => provider.current());
