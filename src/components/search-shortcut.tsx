"use client";

import { useShortcut } from "@/lib/ui/shortcuts";

/** Opens the search over all projects from any page. */
export function SearchShortcut() {
  // A full load, so that a page with unsaved edits can ask first.
  useShortcut("searchAll", () => window.location.assign("/search"));
  return null;
}
