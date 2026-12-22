"use client";

import type { KeyboardEvent, PointerEvent } from "react";

import { cn } from "@/lib/utils";

type Props = {
  label: string;
  axis: "x" | "y";
  /** -1 when the sized panel is after the handle, so dragging towards it shrinks it. */
  direction: 1 | -1;
  size: number;
  min: number;
  max: number;
  onResize: (size: number) => void;
};

export function ResizeHandle({ label, axis, direction, size, min, max, onResize }: Props) {
  const set = (next: number) => onResize(Math.round(Math.min(max, Math.max(min, next))));
  const position = (e: { clientX: number; clientY: number }) => (axis === "x" ? e.clientX : e.clientY);

  function drag(event: PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    const target = event.currentTarget;
    const start = position(event);
    target.setPointerCapture(event.pointerId);
    const move = (e: globalThis.PointerEvent) => set(size + (position(e) - start) * direction);
    target.addEventListener("pointermove", move);
    target.addEventListener("lostpointercapture", () => target.removeEventListener("pointermove", move), { once: true });
  }

  function key(event: KeyboardEvent) {
    const step = { x: ["ArrowLeft", "ArrowRight"], y: ["ArrowUp", "ArrowDown"] }[axis].indexOf(event.key);
    if (step < 0) return;
    event.preventDefault();
    set(size + (step ? 16 : -16) * direction);
  }

  return (
    <div
      role="separator" tabIndex={0} aria-label={label} aria-valuenow={size} aria-valuemin={min} aria-valuemax={max}
      aria-orientation={axis === "x" ? "vertical" : "horizontal"} onPointerDown={drag} onKeyDown={key}
      className={cn(
        "bg-border hover:bg-ring focus-visible:bg-ring hidden shrink-0 touch-none lg:block",
        axis === "x" ? "w-1 cursor-col-resize" : "h-1 cursor-row-resize",
      )}
    />
  );
}
