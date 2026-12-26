import { msg } from "@/lib/i18n";
/** What an alert can say. Safe to import in the browser. */
export const CATEGORIES = {
  finished: { label: msg("A run finishes"), hint: msg("Including a pushed CI fix.") },
  failed: { label: msg("A run fails"), hint: msg("Errors, spent budgets, runs cut off by a restart, failed database backups, failed checks after an update and live apps that stop answering.") },
  needsYou: { label: msg("Plenum needs you"), hint: msg("A plan to approve, a stuck agent, or CI repair giving up.") },
} as const;

export type Category = keyof typeof CATEGORIES;

/** Fixed titles: alerts leave the app, so they never carry code, secrets or model output. */
export const ALERTS = {
  finished: { category: "finished", title: msg("Run finished") },
  failed: { category: "failed", title: msg("Run failed") },
  interrupted: { category: "failed", title: msg("Run interrupted by a restart") },
  stuck: { category: "needsYou", title: msg("An agent is stuck and needs you") },
  plan: { category: "needsYou", title: msg("Plan ready for your review") },
  backup_failed: { category: "failed", title: msg("Database backup failed") },
  selfcheck_failed: { category: "failed", title: msg("Self-check failed after an update"), path: "/server" },
  app_down: { category: "failed", title: msg("A live app stopped answering"), path: "/apps" },
  repair_pushed: { category: "finished", title: msg("CI repair pushed a fix") },
  repair_failed: { category: "failed", title: msg("CI repair failed") },
  repair_limit: { category: "needsYou", title: msg("CI repair needs you") },
  schedule_pr: { category: "finished", title: msg("Scheduled run opened a pull request") },
  schedule_changes: { category: "needsYou", title: msg("Scheduled run left changes to review") },
  schedule_failed: { category: "failed", title: msg("Scheduled run failed") },
} as const satisfies Record<string, { category: Category; title: string; path?: string }>;

export type Alert = keyof typeof ALERTS;
