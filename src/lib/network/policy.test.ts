import { beforeEach, expect, test, vi } from "vitest";

import { proxyUrl, readCredentials } from "./policy";

beforeEach(() => vi.stubEnv("APP_ENCRYPTION_KEY", "k".repeat(32)));

test("proxy credentials name the checkout and cannot be changed", () => {
  const url = new URL(proxyUrl("abc", "codex"));
  expect(readCredentials(url.username, url.password)).toEqual({ checkout: "abc", agent: "codex" });
  expect(readCredentials("other.codex", url.password)).toBeNull();
});
