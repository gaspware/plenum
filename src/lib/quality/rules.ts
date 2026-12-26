/** Safe to import in the browser. */
export const CHECKS = {
  speed: "Speed (needs the preview command)",
  accessibility: "Accessibility (needs the preview command)",
  security: "Security: secrets, weak code and risky packages in the changes, npm and Composer advisories",
} as const;
export type Check = keyof typeof CHECKS;
export type QualityChecks = Partial<Record<Check, boolean>> & { /** The page to measure. */ path?: string };

export const anyCheck = (checks: QualityChecks) => (Object.keys(CHECKS) as Check[]).some((c) => checks[c]);
