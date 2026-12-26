"use client";

import { useSyncExternalStore } from "react";

import { useLocale } from "@/lib/i18n/client";

const never = () => () => {};

/** UTC from the server, the reader's time zone once in the browser. */
export function LocalTime({ iso, className }: { iso: string; className?: string }) {
  const locale = useLocale();
  const text = useSyncExternalStore(
    never,
    () => new Date(iso).toLocaleString(locale === "nb" ? "nb-NO" : undefined, { dateStyle: "medium", timeStyle: "short" }),
    () => `${iso.slice(0, 16).replace("T", " ")} UTC`,
  );
  return <time dateTime={iso} className={className}>{text}</time>;
}
