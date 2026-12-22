import { expect, test } from "vitest";

import { toolLabel } from "./chat";

test("names a tool call in words", () => {
  expect(toolLabel("read", '{"path":"src/a.ts"}')).toBe("Read src/a.ts");
  expect(toolLabel("git_diff", "{}")).toBe("Review the changes");
  expect(toolLabel("shell", '{"command":"np')).toBe('Run {"command":"np');
  expect(toolLabel("other", "{}")).toBe("other");
});
