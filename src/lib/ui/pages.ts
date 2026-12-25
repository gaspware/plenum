import { msg } from "@/lib/i18n";

/** The app's own pages, as the command palette inside a project lists them. */
export const APP_PAGES = [
  ["/", msg("Projects")], ["/inbox", msg("Inbox")], ["/summary", msg("Summary")], ["/board", msg("Task board")],
  ["/chat", msg("Quick chat")], ["/apps", msg("Apps")], ["/search", msg("Search all projects")],
  ["/audit", msg("Activity")], ["/usage", msg("Usage")], ["/settings", msg("Settings")],
] as const;
