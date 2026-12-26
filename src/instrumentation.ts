export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.DATABASE_URL) {
    const { runMigrations } = await import("./db/migrate");
    await runMigrations();
    const { logSetupCode } = await import("./lib/auth/setup-log");
    await logSetupCode();
    const { recoverRuns } = await import("./lib/runs/recover");
    await recoverRuns();
    const { startRepairs } = await import("./lib/ci/repair");
    await startRepairs();
    const { startQueued } = await import("./lib/runs/queue");
    await startQueued();
    const { startSchedules } = await import("./lib/schedules/runner");
    await startSchedules();
    const { startBoard } = await import("./lib/board/runner");
    await startBoard();
    const { startPreviewServer } = await import("./lib/preview/server");
    startPreviewServer();
    const { startIdleStop } = await import("./sandbox/idle");
    startIdleStop();
    const { startBackupSchedule } = await import("./lib/backups/jobs");
    startBackupSchedule();
    const { startSelfCheck } = await import("./lib/server/selfcheck");
    startSelfCheck();
    const { startCleanup } = await import("./lib/server/cleanup");
    startCleanup();
    const { startAppChecks } = await import("./lib/apps");
    startAppChecks();
    const { startSummaries } = await import("./lib/summary");
    startSummaries();
  }
}
