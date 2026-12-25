import { describe, expect, it } from "vitest";

import { MAX_ACTIONS, MAX_MINUTES, readInput, shellQuote, spend } from "./play";

describe("playtest input", () => {
  it("accepts only listed keys and points on the screen", () => {
    expect(readInput({ action: "keys", keys: ["Up", "a"], ms: 99_999 }).ms).toBe(10_000);
    expect(() => readInput({ action: "keys", keys: ["a; rm -rf /"] })).toThrow();
    expect(() => readInput({ action: "click", x: "1; ls", y: 1 })).toThrow();
    expect(() => readInput({ action: "click", x: 2000, y: 1 })).toThrow();
  });

  it("quotes the command for the shell", () => {
    expect(shellQuote("a 'b'")).toBe(`'a '\\''b'\\'''`);
  });

  it("stops after its time or its actions", () => {
    const late = new AbortController().signal;
    spend(late, 0);
    expect(() => spend(late, MAX_MINUTES * 60_000 + 1)).toThrow("limit");
    const busy = new AbortController().signal;
    for (let i = 0; i < MAX_ACTIONS; i++) spend(busy, 0);
    expect(() => spend(busy, 0)).toThrow("limit");
  });
});
