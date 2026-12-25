import { msg } from "@/lib/i18n";
/**
 * VBA modules exported from Excel. The editor imports them only with CRLF line endings, in the
 * Windows code page and with their header lines, so files stay that way on disk while people and
 * agents see ordinary text.
 */

/** The code page's characters for bytes 0x80-0x9F; every other byte is its own code point. */
const HIGH = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008DŽ\u008F\u0090‘’“”•–—˜™š›œ\u009DžŸ";

export const isVbaPath = (path: string) => /\.(bas|cls|frm)$/i.test(path);
export const isWorkbookPath = (path: string) => /\.(xlsx|xlsm|xlsb|xls|xltx|xltm|xlam|xla)$/i.test(path);
/** The binary half of a user form. */
export const isFormDataPath = (path: string) => /\.frx$/i.test(path);

export const WORKBOOK_NOTICE =
  "Plenum does not open workbooks, because they can hold sensitive data. Remove it from the repository and add the exported code instead.";

/** Tells an exported module from a LaTeX class or another language's .bas file. */
const isModule = (text: string) => /^Attribute VB_Name\b/m.test(text);

export const decode1252 = (data: Buffer) =>
  data.toString("latin1").replace(/[\x80-\x9f]/g, (c) => HIGH[c.charCodeAt(0) - 0x80]);

function utf8(data: Buffer) {
  try {
    // ignoreBOM keeps a byte order mark, so saving does not drop it.
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data);
  } catch {
    return null;
  }
}

/** The file's text, or null when it is not one. */
export function decodeText(path: string, data: Buffer): string | null {
  if (data.includes(0)) return null;
  const text = utf8(data);
  if (text !== null || !isVbaPath(path)) return text;
  const legacy = decode1252(data);
  return isModule(legacy) ? legacy : null;
}

/** For output that mixes files, such as a diff: each line in whichever encoding it is. */
export function decodeLines(data: Buffer): string {
  const whole = utf8(data);
  if (whole !== null) return whole;
  return data.toString("latin1").split("\n").map((line) => {
    const bytes = Buffer.from(line, "latin1");
    return utf8(bytes) ?? decode1252(bytes);
  }).join("\n");
}

function encode1252(text: string) {
  const bytes = Buffer.alloc(text.length);
  let i = 0;
  for (const c of text) {
    const code = c.codePointAt(0)!;
    const high = HIGH.indexOf(c);
    if (high >= 0) bytes[i++] = 0x80 + high;
    else if (code < 0x80 || (code >= 0xa0 && code <= 0xff)) bytes[i++] = code;
    else throw new Error(msg(`Excel's VBA editor cannot hold "${c}". Build it in code with ChrW(${code}) instead.`));
  }
  return bytes.subarray(0, i);
}

/** The bytes to save. `previous` is the file as it is now, if it exists. */
export function encodeText(path: string, text: string, previous: Buffer | null): Buffer {
  const before = previous ? (decodeText(path, previous) ?? "") : "";
  if (!isVbaPath(path) || !(isModule(text) || isModule(before))) return Buffer.from(text);
  const lines = text.replace(/\r\n|\r|\n/g, "\r\n");
  // A module already kept as UTF-8 stays that way; silently converting it would surprise.
  const unicode = previous && utf8(previous) !== null && previous.some((byte) => byte > 0x7f);
  return unicode ? Buffer.from(lines) : encode1252(lines);
}

/** An agent must not lose the lines that make a module importable. */
export function checkHeader(path: string, text: string, previous: Buffer | null) {
  const before = previous && isVbaPath(path) ? (decodeText(path, previous) ?? "") : "";
  if (!isModule(before)) return;
  if (!isModule(text) || (before.startsWith("VERSION ") && !text.startsWith("VERSION "))) {
    throw new Error(msg("Keep the module's header: the VERSION block and the Attribute lines must stay at the top."));
  }
}

/** Added to the agents' instructions when the repository holds macros or Office Scripts. */
export function officeNote({ vba, officeScripts }: { vba: boolean; officeScripts: boolean }) {
  return [
    vba &&
      "Excel VBA: the .bas, .cls and .frm files are exported from a workbook, and the user imports them back by hand. " +
      "Excel is not available, so you cannot run or test VBA; check it by reading, and say that it is untested. " +
      "Change these files with the edit and write tools, not the shell, so their Windows encoding and line endings are kept. " +
      "Keep the VERSION block and Attribute lines at the top, use only Windows-1252 characters, and leave .frx files alone.",
    officeScripts &&
      "Office Scripts: these run only inside Excel, so you cannot run them. Keep a `main(workbook: ExcelScript.Workbook)` " +
      "function, use no imports or external libraries and avoid `any`. " +
      "Type-check changed scripts with `office-check <files>` in the shell, and say that they were not run in Excel.",
    (vba || officeScripts) && "Never open or ask for a workbook: its contents are sensitive.",
  ].filter(Boolean).join("\n");
}
