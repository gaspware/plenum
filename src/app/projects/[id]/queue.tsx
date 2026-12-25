"use client";

/** Messages sent while the agents were busy, above the message box. */
import { msg } from "@/lib/i18n";
import { ImageIcon, Pencil, SendHorizontal, X } from "lucide-react";

import { browserT } from "@/lib/i18n";
import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import type { QueuedItem } from "@/lib/runs/events";

type Props = {
  items: QueuedItem[];
  running: boolean;
  onSend: (item: QueuedItem) => void;
  onEdit: (item: QueuedItem) => void;
  onRemove: (item: QueuedItem) => void;
};

const label = (item: QueuedItem) => {
  if (item.held) return msg("Paused");
  if (item.kind === "steer") return browserT("Next step");
  return item.mode === "implement" ? browserT("After this run") : browserT("Then /{mode}", { mode: item.mode });
};

export function Queue({ items, running, onSend, onEdit, onRemove }: Props) {
  const tr = useT();
  if (!items.length) return null;
  const paused = items.some((item) => item.held);
  return (
    <section aria-label={tr("Waiting messages")} className="space-y-1">
      <p role="status" className="text-muted-foreground text-xs">
        {paused
          ? <T k={"Paused because the last run stopped, failed or made a plan. Send or remove each one."} />
          : tr("{length} waiting", { length: items.length })}
      </p>
      <ul className="max-h-[min(12rem,30dvh)] space-y-1 overflow-auto">
        {items.map((item) => {
          // A running run can take any message now; otherwise sending starts it.
          const sendable = item.held || (running && item.kind === "next");
          const send = running ? tr("Add to this run") : tr("Send now");
          return (
            <li key={item.id} className="flex items-center gap-1 rounded-md border border-dashed py-1 pr-1 pl-2">
              <div className="min-w-0 flex-1">
                <p className={`text-xs font-medium ${item.held ? "text-destructive" : "text-muted-foreground"}`}>
                  {label(item)}
                  {item.imageIds.length > 0 && (
                    <span className="ml-2 inline-flex items-center gap-0.5 align-middle">
                      <ImageIcon aria-hidden className="size-3" />
                      {item.imageIds.length}
                      <span className="sr-only">{" "}<T k="images" /></span>
                    </span>
                  )}
                </p>
                <p className="line-clamp-2 text-sm break-words" title={item.text}>{item.text}</p>
              </div>
              {sendable && (
                <Button type="button" variant="ghost" size="icon" aria-label={send} title={send} onClick={() => onSend(item)}>
                  <SendHorizontal />
                </Button>
              )}
              <Button type="button" variant="ghost" size="icon" aria-label={tr("Edit message")} title={tr("Edit")} onClick={() => onEdit(item)}>
                <Pencil />
              </Button>
              <Button type="button" variant="ghost" size="icon" aria-label={tr("Remove message")} title={tr("Remove")} onClick={() => onRemove(item)}>
                <X />
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
