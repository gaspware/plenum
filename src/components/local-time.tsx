"use client";

import { useSyncExternalStore } from "react";

const never = () => () => {};

/** UTC from the server, the reader's time zone once in the browser. */
export function LocalTime({ iso, className }: { iso: string; className?: string }) {
  const text = useSyncExternalStore(
    never,
    () => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }),
    () => `${iso.slice(0, 16).replace("T", " ")} UTC`,
  );
  return <time dateTime={iso} className={className}>{text}</time>;
}
