import { describe, expect, it } from "vitest";

import { proofMarkdown } from "./proof";

describe("proof of work in a pull request", () => {
  const proof = { runId: "r", screenshots: [], files: 1, tokens: 1200, costUsd: 0.0421, unpricedTokens: 0 };

  it("states the result and the cost, without the test output", () => {
    const text = proofMarkdown(
      { ...proof, tests: { command: "npm test", passed: false, seconds: 3, output: "secret output" } },
      new Date("2026-01-02T03:04:05Z"),
    );
    expect(text).toContain("❌ failed (`npm test`, 3 s)");
    expect(text).toContain("$0.042, 1,200 tokens");
    expect(text).not.toContain("secret output");
  });

  it("gives only tokens for models without a price", () => {
    expect(proofMarkdown({ ...proof, costUsd: 0, unpricedTokens: 1200 }, new Date())).toContain("- Cost: 1,200 tokens");
  });
});
