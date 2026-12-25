"use client";

import { useEffect, useState } from "react";

import { field } from "@/components/page";
import { T } from "@/lib/i18n/client";

/** The time is one on this browser's clock, so its zone is saved with it. */
export function SummaryTime({ time, timeZone }: { time: string | null; timeZone: string | null }) {
  const [zone, setZone] = useState(timeZone ?? "UTC");
  // Known only in the browser, and saved anew each time, so it follows a move.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setZone(Intl.DateTimeFormat().resolvedOptions().timeZone), []);
  return (
    <label className="block text-sm">
      <T k="Send a morning summary at (empty for none)" />
      <input type="time" name="summaryTime" defaultValue={time ?? ""} className={field} />
      <input type="hidden" name="timeZone" value={zone} />
      <span className="text-muted-foreground block text-xs">{zone}</span>
    </label>
  );
}
