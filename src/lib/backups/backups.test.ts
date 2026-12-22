import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { backupPath, DEFAULTS, getSettings, listBackups, prune, saveSettings } from "./index";
import { lastSlot } from "./jobs";
import { backupName } from "./names";

beforeEach(async () => { process.env.BACKUP_DIR = await mkdtemp(path.join(tmpdir(), "backups-")); });
afterEach(async () => { await rm(process.env.BACKUP_DIR!, { recursive: true }); });

async function fake(day: number, trigger: "manual" | "scheduled") {
  const name = backupName(new Date(Date.UTC(2026, 0, day, 3)));
  await writeFile(backupPath(name), "x");
  await writeFile(`${backupPath(name)}.json`, JSON.stringify({ trigger }));
  return name;
}

describe("backups", () => {
  it("names files by UTC time and refuses any other path", () => {
    expect(backupName(new Date("2026-12-22T03:04:05.678Z"))).toBe("plenum-20261222-030405.dump");
    expect(() => backupPath("../settings.json")).toThrow();
  });

  it("prunes old scheduled backups and keeps manual ones", async () => {
    const manual = await fake(1, "manual");
    await fake(2, "scheduled");
    const kept = [await fake(4, "scheduled"), await fake(3, "scheduled")];
    await prune(2);
    expect((await listBackups()).map((b) => b.name)).toEqual([...kept, manual]);
  });

  it("is on by default and keeps saved settings", async () => {
    expect(await getSettings()).toEqual(DEFAULTS);
    await saveSettings({ daily: false, hour: 5, keep: 2 });
    expect(await getSettings()).toEqual({ daily: false, hour: 5, keep: 2 });
  });

  it("finds the last time the schedule asked for", () => {
    expect(lastSlot(3, new Date("2026-03-02T02:59:00Z")).toISOString()).toBe("2026-03-01T03:00:00.000Z");
    expect(lastSlot(3, new Date("2026-03-02T03:00:00Z")).toISOString()).toBe("2026-03-02T03:00:00.000Z");
  });
});
