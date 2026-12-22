import { describe, expect, it } from "vitest";

import { findMentions, insertMention, removeMentions, typedMention } from "./file-mentions";

const paths = ["src/a.ts", "my notes.md", "app/[id]/page.tsx", "node_modules/@x/y.js"];
const found = (text: string) => findMentions(text, paths).map((m) => m.path);

describe("file mentions", () => {
  it("finds only existing files, without the punctuation after them", () => {
    expect(found('See @src/a.ts, (@app/[id]/page.tsx) and @"my notes.md".')).toEqual(
      ["src/a.ts", "app/[id]/page.tsx", "my notes.md"],
    );
    expect(found("mail a@src/a.ts, install @types/node, ask @ada")).toEqual([]);
  });

  it("tells what is being typed at the caret", () => {
    expect(typedMention("fix @src/a", 10)).toEqual({ start: 4, query: "src/a" });
    expect(typedMention('@"my no', 7)).toEqual({ start: 0, query: "my no" });
    expect(typedMention("fix @src/a now", 14)).toBeNull();
    expect(typedMention("a@b", 3)).toBeNull();
  });

  it("inserts and removes a mention", () => {
    expect(insertMention("fix @no now", 4, 7, "my notes.md")).toEqual({ text: 'fix @"my notes.md" now', caret: 19 });
    expect(removeMentions("fix @src/a.ts and @src/a.ts.", "src/a.ts", paths)).toBe("fix and .");
  });
});
