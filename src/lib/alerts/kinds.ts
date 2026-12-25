/** What an alert can say. Safe to import in the browser. */
export const CATEGORIES = {
  finished: { label: "A run finishes", hint: "Including a pushed CI fix." },
  failed: { label: "A run fails", hint: "Errors, spent budgets, runs cut off by a restart, failed database backups, failed checks after an update and live apps that stop answering." },
  needsYou: { label: "Plenum needs you", hint: "A plan to approve, or CI repair giving up." },
} as const;

export type Category = keyof typeof CATEGORIES;

/** Fixed titles: alerts leave the app, so they never carry code, secrets or model output. */
export const ALERTS = {
  finished: { category: "finished", title: "Run finished" },
  failed: { category: "failed", title: "Run failed" },
  interrupted: { category: "failed", title: "Run interrupted by a restart" },
  plan: { category: "needsYou", title: "Plan ready for your review" },
  backup_failed: { category: "failed", title: "Database backup failed" },
  selfcheck_failed: { category: "failed", title: "Self-check failed after an update", path: "/server" },
  app_down: { category: "failed", title: "A live app stopped answering", path: "/apps" },
  repair_pushed: { category: "finished", title: "CI repair pushed a fix" },
  repair_failed: { category: "failed", title: "CI repair failed" },
  repair_limit: { category: "needsYou", title: "CI repair needs you" },
  schedule_pr: { category: "finished", title: "Scheduled run opened a pull request" },
  schedule_changes: { category: "needsYou", title: "Scheduled run left changes to review" },
  schedule_failed: { category: "failed", title: "Scheduled run failed" },
} as const satisfies Record<string, { category: Category; title: string; path?: string }>;

export type Alert = keyof typeof ALERTS;
