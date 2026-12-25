/** Turns a file of the workspace into blocks for the chat: a picture, a table, a page or a notebook. */
import type { Block } from "./shared";
import { msg } from "@/lib/i18n";

export const MAX_DISPLAY_BYTES = 8 * 1024 * 1024;
/** Stored with the run's events and sent to every open chat. */
const MAX_TOTAL = 3 * 1024 * 1024;
const MAX_IMAGE = 2 * 1024 * 1024;
const MAX_TEXT = 20_000;
const MAX_ROWS = 200;
const MAX_COLUMNS = 50;
const MAX_CELL = 500;

const IMAGES: Record<string, { type: string; magic?: RegExp }> = {
  png: { type: "image/png", magic: /^\x89PNG/ },
  jpg: { type: "image/jpeg", magic: /^\xff\xd8/ },
  jpeg: { type: "image/jpeg", magic: /^\xff\xd8/ },
  gif: { type: "image/gif", magic: /^GIF8/ },
  webp: { type: "image/webp", magic: /^RIFF[\s\S]{4}WEBP/ },
  svg: { type: "image/svg+xml" },
};

const clip = (text: string, max = MAX_TEXT) => (text.length > max ? `${text.slice(0, max)}\n[cut off]` : text);
// Terminal colours, as in a notebook's tracebacks.
const plain = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, "");

/** RFC 4180: quoted fields may hold the separator, quotes and line breaks. */
export function parseTable(text: string, separator: "," | "\t"): Block {
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false, total = 0;
  const endRow = () => {
    row.push(field);
    if (row.length > 1 || row[0]) {
      total++;
      if (rows.length <= MAX_ROWS) rows.push(row.slice(0, MAX_COLUMNS).map((cell) => cell.slice(0, MAX_CELL)));
    }
    row = [];
    field = "";
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') field += text[++i];
      else quoted = false;
    } else if (c === '"' && !field) quoted = true;
    else if (c === separator) {
      row.push(field);
      field = "";
    } else if (c === "\n") endRow();
    else if (c !== "\r") field += c;
  }
  if (field || row.length) endRow();
  const [columns = [], ...body] = rows;
  return { kind: "table", columns, rows: body, total: Math.max(total - 1, 0) };
}

type Cell = { cell_type?: string; source?: unknown; outputs?: Output[] };
type Output = { output_type?: string; text?: unknown; data?: Record<string, unknown>; ename?: string; evalue?: string };

/** Notebook text is a string or a list of lines. */
const joined = (value: unknown) => (Array.isArray(value) ? value.join("") : typeof value === "string" ? value : "");

/** The richest form of an output that can be shown safely. */
function outputBlock(output: Output): Block | null {
  if (output.output_type === "stream") return { kind: "text", text: clip(plain(joined(output.text))) };
  if (output.output_type === "error") return { kind: "text", text: clip(`${output.ename}: ${plain(output.evalue ?? "")}`) };
  const data = output.data ?? {};
  for (const type of ["image/png", "image/jpeg"]) {
    const base64 = joined(data[type]).replace(/\s/g, "");
    if (base64 && /^[A-Za-z0-9+/=]+$/.test(base64)) return { kind: "image", src: `data:${type};base64,${base64}` };
  }
  const svg = joined(data["image/svg+xml"]);
  if (svg) return { kind: "image", src: `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}` };
  const html = joined(data["text/html"]);
  if (html) return { kind: "html", html };
  const markdown = joined(data["text/markdown"]);
  if (markdown) return { kind: "markdown", text: clip(markdown) };
  const text = joined(data["text/plain"]);
  return text ? { kind: "text", text: clip(plain(text)) } : null;
}

function notebook(text: string): Block[] {
  let cells: Cell[];
  try {
    cells = (JSON.parse(text) as { cells: Cell[] }).cells;
    if (!Array.isArray(cells)) throw new Error();
  } catch {
    throw new Error(msg("Not a Jupyter notebook."));
  }
  return cells.flatMap((cell): Block[] => {
    const source = clip(joined(cell?.source));
    if (cell?.cell_type === "markdown") return source ? [{ kind: "markdown", text: source }] : [];
    const outputs = Array.isArray(cell?.outputs) ? cell.outputs.flatMap((o) => outputBlock(o ?? {}) ?? []) : [];
    return source ? [{ kind: "code", text: source }, ...outputs] : outputs;
  });
}

const size = (block: Block) =>
  block.kind === "image" ? block.src.length
    : block.kind === "html" ? block.html.length
    : block.kind === "table" ? JSON.stringify(block).length
    : block.text.length;

/** `scrub` takes secret values out of everything that is read as text. */
export function displayBlocks(path: string, data: Buffer, scrub: (text: string) => string = (t) => t): Block[] {
  const extension = path.split(".").at(-1)!.toLowerCase();
  const image = IMAGES[extension];
  let blocks: Block[];
  if (image) {
    if (image.magic && !image.magic.test(data.subarray(0, 16).toString("latin1"))) throw new Error(msg(`Not a ${extension} image.`));
    const bytes = image.magic ? data : Buffer.from(scrub(data.toString()));
    if (bytes.length > MAX_IMAGE) throw new Error(msg("The image is over 2 MB. Save it smaller."));
    blocks = [{ kind: "image", src: `data:${image.type};base64,${bytes.toString("base64")}` }];
  } else {
    if (data.subarray(0, 8000).includes(0)) throw new Error(msg("This file is binary and cannot be shown."));
    const text = scrub(data.toString());
    if (extension === "csv" || extension === "tsv") blocks = [parseTable(text, extension === "csv" ? "," : "\t")];
    else if (extension === "ipynb") blocks = notebook(text);
    else if (extension === "html" || extension === "htm") blocks = [{ kind: "html", html: text }];
    else if (extension === "md") blocks = [{ kind: "markdown", text: clip(text) }];
    else blocks = [{ kind: "text", text: clip(text) }];
  }
  if (!blocks.length) throw new Error(msg("There is nothing to show in this file."));
  let total = 0;
  const kept = blocks.filter((block) => (total += size(block)) <= MAX_TOTAL);
  if (kept.length < blocks.length) kept.push({ kind: "text", text: "[The rest is too large to show here. Open the file to see it.]" });
  return kept;
}
