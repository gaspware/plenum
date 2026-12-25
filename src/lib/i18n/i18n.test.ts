import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, test } from "vitest";

import { browserT, preferredLocale, translate } from "./index";
import { nb } from "./nb";

const SRC = fileURLToPath(new URL("../..", import.meta.url));
const files = readdirSync(SRC, { recursive: true, encoding: "utf8" })
  .filter((f) => /\.tsx?$/.test(f) && !f.includes(".test.") && !f.startsWith(join("lib", "i18n")))
  .map((f) => join(SRC, f));

/** The key of a template literal inside `msg()`: each value becomes a placeholder, numbered. */
const keyOf = (node: ts.Node): string | null => {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isTemplateExpression(node)) return node.templateSpans.reduce((key, span, i) => `${key}{${i}}${span.literal.text}`, node.head.text);
  return null;
};

const used = new Map<string, string>();
const bare: string[] = [];
for (const file of files) {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const at = (node: ts.Node) => `${relative(SRC, file)}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
  const add = (node: ts.Node): void => {
    if (ts.isConditionalExpression(node)) return void [node.whenTrue, node.whenFalse].forEach(add);
    const key = keyOf(node);
    if (key !== null) used.set(key, at(node));
  };
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const name = node.expression.text;
      if (["tr", "msg", "browserT"].includes(name) && node.arguments[0]) add(node.arguments[0]);
      if (name === "translate" && node.arguments[1]) add(node.arguments[1]);
    }
    if (ts.isJsxAttribute(node) && node.name.getText() === "k" && node.initializer) {
      const value = ts.isJsxExpression(node.initializer) ? node.initializer.expression : node.initializer;
      // A JSX attribute in quotes has HTML entities; the codebase writes the characters themselves.
      if (value) add(value);
    }
    if (ts.isJsxText(node) && /[A-Za-z]{2}/.test(node.text)) bare.push(`${at(node)} ${node.text.trim()}`);
    if (ts.isJsxAttribute(node) && ["title", "placeholder", "aria-label", "alt"].includes(node.name.getText())
      && node.initializer && ts.isStringLiteral(node.initializer) && /[a-z]{2} /.test(node.initializer.text)) bare.push(`${at(node)} ${node.initializer.text}`);
    ts.forEachChild(node, visit);
  };
  visit(source);
}

const names = (text: string) => [...text.matchAll(/\{\w+\}|<\/?\d+\/?>/g)].map((m) => m[0]).sort();

describe("Norwegian", () => {
  test("every text in the interface has a translation", () => {
    expect([...used].filter(([key]) => !Object.hasOwn(nb, key)).map(([key, where]) => `${where} ${JSON.stringify(key)}`)).toEqual([]);
  });

  test("no translation is left over", () => {
    expect(Object.keys(nb).filter((key) => !used.has(key))).toEqual([]);
  });

  test("translations keep the same values and elements", () => {
    expect(Object.entries(nb).filter(([en, no]) => names(en).join() !== names(no).join()).map(([en]) => en)).toEqual([]);
  });

  test("no screen has text outside the language files", () => {
    expect(bare).toEqual([]);
  });
});

describe("translate", () => {
  test("fills values, and recognises a message the server filled in", () => {
    expect(translate("en", "Inbox ({waiting})", { waiting: 2 })).toBe("Inbox (2)");
    expect(translate("nb", "Inbox ({waiting})", { waiting: 2 })).toBe("Innboks (2)");
    expect(translate("nb", "Delete the row 3?")).toBe("Slette raden 3?");
    expect(translate("nb", "Text nobody wrote down")).toBe("Text nobody wrote down");
    expect(browserT("Save")).toBe("Save");
  });

  test("follows the browser until someone chooses", () => {
    expect(preferredLocale("nb-NO,nb;q=0.9,en;q=0.8")).toBe("nb");
    expect(preferredLocale("en-GB,no;q=0.5")).toBe("en");
    expect(preferredLocale(null)).toBe("en");
  });
});
