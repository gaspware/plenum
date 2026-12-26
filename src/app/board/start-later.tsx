"use client";

import { useState } from "react";

import { T } from "@/lib/i18n/client";
import { field } from "@/components/page";
import { Button } from "@/components/ui/button";

/** Turns the queue on at a time in the reader's time zone, as for overnight work. */
export function StartLater() {
  const [value, setValue] = useState("");
  return (
    <form method="post" action="/api/board" className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="action" value="start" />
      <input type="hidden" name="startsAt" value={value ? new Date(value).toISOString() : ""} />
      <label className="text-sm">
        <T k="Or start at" />
        <input type="datetime-local" required value={value} onChange={(e) => setValue(e.target.value)} className={field} />
      </label>
      <Button type="submit" variant="outline"><T k="Start then" /></Button>
    </form>
  );
}
