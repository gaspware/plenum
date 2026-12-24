import { describe, expect, it } from "vitest";

import { setupPlan } from "./rules";

describe("setupPlan", () => {
  it("reads commands and environment from JSON with comments", () => {
    expect(setupPlan(`{
      // tools
      "image": "node:22", /* not used */
      "postCreateCommand": { "deps": "npm ci // keep", "gen": ["npm", "run", "gen"] },
      "onCreateCommand": "echo hi",
      "containerEnv": { "A": "1", "B": "\${localEnv:B}" },
    }`)).toEqual({
      steps: [
        { name: "onCreateCommand", command: ["sh", "-c", "echo hi"] },
        { name: "postCreateCommand.deps", command: ["sh", "-c", "npm ci // keep"] },
        { name: "postCreateCommand.gen", command: ["npm", "run", "gen"] },
      ],
      env: ["A=1"], ignored: ["image"],
    });
  });
});
