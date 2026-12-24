import { expect, test } from "vitest";

import { groupAlerts } from "./alerts";

const alert = (number: number, severity: string, patched: string) => ({
  number, html_url: `https://example.com/${number}`,
  dependency: { package: { ecosystem: "npm", name: "left-pad" }, manifest_path: "package-lock.json" },
  security_advisory: { summary: "Bad" },
  security_vulnerability: { severity, vulnerable_version_range: "< 9", first_patched_version: { identifier: patched } },
});

test("groups one package's alerts, with the worst severity and the highest fix", () => {
  expect(groupAlerts([alert(1, "low", "1.9.0"), alert(2, "high", "1.10.0")])).toMatchObject([
    { name: "left-pad", severity: "high", fixedIn: "1.10.0", advisories: [{ number: 1 }, { number: 2 }] },
  ]);
});
