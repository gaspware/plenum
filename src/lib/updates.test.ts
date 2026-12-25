import { expect, test } from "vitest";

import { isNewer, upgradeSteps } from "./updates";

test("compares release versions", () => {
  expect(isNewer("v1.10.0", "1.9.3")).toBe(true);
  expect(isNewer("1.0.0", "1.0.0")).toBe(false);
  expect(isNewer("0.9.0", "1.0.0")).toBe(false);
  expect(isNewer("nightly", "1.0.0")).toBe(false);
});

test("says how this install is upgraded", () => {
  const steps = (PLENUM_DEPLOY?: string, PLENUM_BRANCH?: string) => upgradeSteps("1.3.0", { PLENUM_DEPLOY, PLENUM_BRANCH }).text;
  expect(steps("coolify", "main")).toBe("Redeploy in Coolify.");
  expect(steps("coolify", "release/1.3")).toBe("Redeploy in Coolify.");
  expect(steps("coolify", '"release/1.2"')).toContain("change the branch to {branch}, then");
  expect(steps("coolify", "")).toContain("If it builds from a release branch");
  expect(steps("images")).toContain("PLENUM_VERSION");
  expect(steps()).toContain("Check out");
});
