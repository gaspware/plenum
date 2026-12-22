import { describe, expect, it } from "vitest";

import { closeTab, NO_TABS, openTab, tabLabels } from "./tabs";

const three = { paths: ["a", "b", "c"], active: "b" };

describe("tabs", () => {
  it("opens after the active tab and switches to an open one", () => {
    expect(openTab(NO_TABS, "a")).toEqual({ paths: ["a"], active: "a" });
    expect(openTab(three, "d")).toEqual({ paths: ["a", "b", "d", "c"], active: "d" });
    expect(openTab(three, "c")).toEqual({ paths: ["a", "b", "c"], active: "c" });
  });

  it("shows a neighbour after closing the active tab", () => {
    expect(closeTab(three, "b")).toEqual({ paths: ["a", "c"], active: "c" });
    expect(closeTab({ ...three, active: "c" }, "c")).toEqual({ paths: ["a", "b"], active: "b" });
    expect(closeTab(three, "a")).toEqual({ paths: ["b", "c"], active: "b" });
    expect(closeTab({ paths: ["a"], active: "a" }, "a")).toEqual(NO_TABS);
    expect(closeTab(three, "x")).toEqual(three);
  });

  it("adds the folder where names repeat", () => {
    expect(tabLabels(["src/a/page.tsx", "src/b/page.tsx", "x.ts"])).toEqual(["a/page.tsx", "b/page.tsx", "x.ts"]);
  });
});
