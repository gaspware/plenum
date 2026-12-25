import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { getUpdater, redeploy, requestUpdate } from "./updater";

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "updater-"));
  vi.stubEnv("BACKUP_DIR", directory);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

const ready = (upgrade: boolean) => writeFile(path.join(directory, "updater.ready"), JSON.stringify({ upgrade }));

test("nothing is asked of a host without an updater", async () => {
  expect(await requestUpdate("backup")).toBe(false);
  expect((await getUpdater()).installed).toBe(false);
});

test("one request at a time is left for the host", async () => {
  await ready(true);
  expect(await requestUpdate("upgrade")).toBe(true);
  expect(await readFile(path.join(directory, "updater.request"), "utf8")).toBe("upgrade");
  expect(await requestUpdate("backup")).toBe(false);
});

test("a host that cannot upgrade only takes backups", async () => {
  await ready(false);
  expect(await requestUpdate("rollback")).toBe(false);
  expect(await requestUpdate("backup")).toBe(true);
});

test("redeploy calls the webhook with its token, only when both are set", async () => {
  const send = vi.fn(async () => new Response("ok"));
  expect(await redeploy({ PLENUM_REDEPLOY_WEBHOOK: "https://c.example/deploy" }, send)).toBe(false);
  expect(await redeploy({ PLENUM_REDEPLOY_WEBHOOK: "https://c.example/deploy", PLENUM_REDEPLOY_TOKEN: "t" }, send)).toBe(true);
  expect(send).toHaveBeenCalledExactlyOnceWith("https://c.example/deploy", expect.objectContaining({ headers: { Authorization: "Bearer t" } }));
});
