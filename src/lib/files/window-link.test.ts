import { afterEach, describe, expect, it, vi } from "vitest";

import { ASK_AI, FILES_CHANGED } from "./signals";
import { askOtherWindow, linkWindows } from "./window-link";

const closers: (() => void)[] = [];

/** One EventTarget stands in for each window. */
function open(chatScope?: string) {
  const window = new EventTarget();
  vi.stubGlobal("window", window);
  closers.push(linkWindows("p1", chatScope));
  const asked: string[] = [];
  let changes = 0;
  window.addEventListener(ASK_AI, (e) => asked.push((e as CustomEvent<string>).detail));
  window.addEventListener(FILES_CHANGED, () => changes++);
  return { window, asked, changes: () => changes };
}

// Dispatches go to the window stubbed last when the message arrives, so tests stub the receiver.
afterEach(() => {
  closers.splice(0).forEach((close) => close());
  vi.unstubAllGlobals();
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

describe("linked windows", () => {
  it("passes a file change on once", async () => {
    const editor = open();
    const workspace = open("");
    editor.window.dispatchEvent(new Event(FILES_CHANGED));
    await settle();
    expect(workspace.changes()).toBe(1);
    expect(editor.changes()).toBe(1);
  });

  it("sends a question to one chat on the same checkout", async () => {
    open("other");
    open("");
    const workspace = open("");
    expect(await askOtherWindow("p1", "", "Why?")).toBe(true);
    await settle();
    expect(workspace.asked).toEqual(["Why?"]);
  });

  it("says when no chat shows the checkout", async () => {
    open("other");
    expect(await askOtherWindow("p1", "", "Why?")).toBe(false);
  });
});
