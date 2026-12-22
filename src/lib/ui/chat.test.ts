import { expect, test } from "vitest";

import { splitCode, toolLabel } from "./chat";

test("separates fenced code from prose", () => {
  expect(splitCode("Run this:\n```sh\nnpm test\n```\nThen push.")).toEqual([
    { code: false, text: "Run this:" },
    { code: true, text: "npm test" },
    { code: false, text: "Then push." },
  ]);
  expect(splitCode("````\n```\n````")).toEqual([{ code: true, text: "```" }]);
  expect(splitCode("```\nstill streaming")).toEqual([{ code: true, text: "still streaming" }]);
});

test("names a tool call in words", () => {
  expect(toolLabel("read", '{"path":"src/a.ts"}')).toBe("Read src/a.ts");
  expect(toolLabel("git_diff", "{}")).toBe("Review the changes");
  expect(toolLabel("shell", '{"command":"np')).toBe('Run {"command":"np');
  expect(toolLabel("other", "{}")).toBe("other");
});
