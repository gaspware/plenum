import { describe, expect, it } from "vitest";

import { createInputQueue } from "./input-queue";

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

describe("input queue", () => {
  it("batches what is typed during a request and keeps the order", async () => {
    const sent: string[] = [];
    let release = () => {};
    const type = createInputQueue((data) => {
      sent.push(data);
      return new Promise((resolve) => (release = () => resolve(true)));
    });
    type("a");
    type("b");
    type("c");
    release();
    await settle();
    expect(sent).toEqual(["a", "bc"]);
  });

  it("splits a large paste without cutting a character", async () => {
    const sent: string[] = [];
    const type = createInputQueue(async (data) => (sent.push(data), true));
    const paste = `${"a".repeat(15_999)}😀z`;
    type(paste);
    await settle();
    expect(sent.map((part) => part.length)).toEqual([15_999, 3]);
    expect(sent.join("")).toBe(paste);
  });

  it("drops what waits when a request fails", async () => {
    const sent: string[] = [];
    let ok = false;
    const type = createInputQueue(async (data) => (sent.push(data), ok));
    type("a");
    type("b");
    await settle();
    ok = true;
    type("c");
    await settle();
    expect(sent).toEqual(["a", "c"]);
  });
});
