/** Wall-clock recurrences in a time zone. Safe to import in the browser; shared by anything that repeats. */

/** `days` are weekdays, 0 for Sunday. `time` is "HH:MM" on the wall clock of `timeZone`. */
export type Recurrence = { days: number[]; time: string; timeZone: string };

export const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function isTimeZone(timeZone: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

export const isTime = (time: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(time);

/** The wall clock of `timeZone` at `at`, written as if it were UTC. */
function wallClock(at: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric",
    hour: "numeric", minute: "numeric", second: "numeric",
  }).formatToParts(at);
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)!.value);
  return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
}

/**
 * The instant a wall-clock time happens. A time the clocks skip moves forward by the skipped hour;
 * one they repeat is taken the first time.
 */
function instant(wall: number, timeZone: string) {
  const offset = (at: number) => wallClock(at, timeZone) - at;
  const day = 86_400_000;
  const candidates = [wall - offset(wall - day), wall - offset(wall + day)];
  const exact = candidates.filter((at) => wallClock(at, timeZone) === wall);
  return exact.length ? Math.min(...exact) : Math.max(...candidates);
}

/** The first occurrence after `after`, or null when no day is chosen. */
export function nextRun({ days, time, timeZone }: Recurrence, after = new Date()): Date | null {
  const [hours, minutes] = time.split(":").map(Number);
  const local = new Date(wallClock(after.getTime(), timeZone));
  for (let ahead = 0; ahead <= 8; ahead++) {
    const date = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + ahead, hours, minutes));
    if (!days.includes(date.getUTCDay())) continue;
    const at = instant(date.getTime(), timeZone);
    if (at > after.getTime()) return new Date(at);
  }
  return null;
}

/** "Every day at 03:00", "Weekdays at 03:00", "Mondays and Fridays at 03:00". */
export function describe({ days, time }: Pick<Recurrence, "days" | "time">) {
  const set = [...new Set(days)].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  const key = [...set].sort().join("");
  const names = set.map((day) => `${DAY_NAMES[day]}s`);
  const when = key === "0123456" ? "Every day" : key === "12345" ? "Weekdays" : key === "06" ? "Weekends"
    : new Intl.ListFormat("en-US").format(names);
  return `${when} at ${time}`;
}
