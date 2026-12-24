import { expect, test } from "vitest";

import { isNewer } from "./updates";

test("compares release versions", () => {
  expect(isNewer("v1.10.0", "1.9.3")).toBe(true);
  expect(isNewer("1.0.0", "1.0.0")).toBe(false);
  expect(isNewer("0.9.0", "1.0.0")).toBe(false);
  expect(isNewer("nightly", "1.0.0")).toBe(false);
});
