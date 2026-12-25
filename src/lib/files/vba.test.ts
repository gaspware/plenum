import { describe, expect, it } from "vitest";

import { checkHeader, decodeLines, decodeText, encodeText } from "./vba";

const module1252 = Buffer.from('Attribute VB_Name = "M"\r\nMsgBox "bl\xe5b\xe6r \x80"\r\n', "latin1");
const text = 'Attribute VB_Name = "M"\r\nMsgBox "blåbær €"\r\n';

describe("exported VBA modules", () => {
  it("round-trips the Windows code page and line endings", () => {
    expect(decodeText("M.bas", module1252)).toBe(text);
    expect(encodeText("M.bas", text.replaceAll("\r\n", "\n"), module1252)).toEqual(module1252);
    expect(encodeText("new.bas", text.replaceAll("\r\n", "\n"), null)).toEqual(module1252);
    expect(decodeLines(Buffer.concat([Buffer.from("+æ\n"), module1252]))).toBe("+æ\n" + text);
  });

  it("leaves other files alone", () => {
    expect(encodeText("thesis.cls", "a\nø\n", null)).toEqual(Buffer.from("a\nø\n"));
    expect(decodeText("a.txt", module1252)).toBeNull();
  });

  it("refuses what would break an import", () => {
    expect(() => encodeText("M.bas", text + "' 🙂\n", module1252)).toThrow("ChrW(128578)");
    expect(() => checkHeader("M.bas", "MsgBox 1", module1252)).toThrow("header");
  });
});
