import { msg } from "@/lib/i18n";
/** SQL for the database viewer, and reading what the command line clients print. No server code. */

export type Engine = "sqlite" | "postgres" | "mariadb";
/** A value as shown. `cut` is one that is too long, or binary, to show whole or to edit. */
export type Cell = string | number | null | { cut: string };
export type Table = { schema?: string; name: string };
export type Result = { columns: string[]; rows: Cell[][]; changes?: number };

export const MAX_CELL = 2_000;

const nul = (text: string) => {
  if (text.includes("\0")) throw new QueryError(msg("Null bytes are not allowed"));
  return text;
};

/** What the database, or the request, got wrong. Its message is shown to the user. */
export class QueryError extends Error {}

export function identifier(engine: Engine, name: string) {
  const quote = engine === "mariadb" ? "`" : '"';
  return `${quote}${nul(name).replaceAll(quote, quote + quote)}${quote}`;
}

export function literal(engine: Engine, value: string | number | null) {
  if (value === null) return "NULL";
  if (typeof value === "number") return String(value);
  // MariaDB also reads backslashes as escapes.
  const escaped = engine === "mariadb" ? nul(value).replaceAll("\\", "\\\\") : nul(value);
  return `'${escaped.replaceAll("'", "''")}'`;
}

export const tableName = (engine: Engine, { schema, name }: Table) =>
  (schema ? `${identifier(engine, schema)}.` : "") + identifier(engine, name);

export type Values = Record<string, string | number | null>;

const pairs = (engine: Engine, values: Values) =>
  Object.entries(values).map(([column, value]) => [identifier(engine, column), literal(engine, value)]);

const where = (engine: Engine, key: Values) => {
  const terms = pairs(engine, key).map(([column, value]) => (value === "NULL" ? `${column} IS NULL` : `${column} = ${value}`));
  if (!terms.length) throw new QueryError(msg("This table has no primary key: change it with SQL"));
  return terms.join(" AND ");
};

export type Change =
  | { action: "update"; key: Values; set: Values }
  | { action: "delete"; key: Values }
  | { action: "insert"; set: Values };

export function changeSql(engine: Engine, table: Table, change: Change) {
  const name = tableName(engine, table);
  if (change.action === "delete") return `DELETE FROM ${name} WHERE ${where(engine, change.key)}`;
  const set = pairs(engine, change.set);
  if (change.action === "update") {
    if (!set.length) throw new QueryError(msg("Nothing to change"));
    return `UPDATE ${name} SET ${set.map((p) => p.join(" = ")).join(", ")} WHERE ${where(engine, change.key)}`;
  }
  if (!set.length) return `INSERT INTO ${name} ${engine === "mariadb" ? "() VALUES ()" : "DEFAULT VALUES"}`;
  return `INSERT INTO ${name} (${set.map((p) => p[0]).join(", ")}) VALUES (${set.map((p) => p[1]).join(", ")})`;
}

export const shown = (value: Cell): Cell =>
  typeof value === "string" && value.length > MAX_CELL ? { cut: `${value.slice(0, MAX_CELL)}…` } : value;

/** `psql --csv`, where `nullMarker` unquoted stands for NULL. The first line is the column names. */
export function parseCsv(text: string, nullMarker: string): Result {
  const lines: Cell[][] = [];
  let line: Cell[] = [];
  const field = /("(?:[^"]|"")*"|[^,\n]*)(,|\n|$)/y;
  while (field.lastIndex < text.length) {
    const match = field.exec(text);
    if (!match) throw new QueryError(msg("Could not read the database's answer"));
    const [, raw, end] = match;
    line.push(raw.startsWith('"') ? raw.slice(1, -1).replaceAll('""', '"') : raw === nullMarker ? null : raw);
    if (end !== ",") {
      lines.push(line);
      line = [];
    }
  }
  return { columns: (lines[0] ?? []).map(String), rows: lines.slice(1) };
}

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
const unescape = (text: string) =>
  text.replace(/&(#x?[0-9a-fA-F]+|\w+);/g, (all, name: string) =>
    name[0] === "#" ? String.fromCodePoint(Number(`0${name.slice(1)}`)) : (ENTITIES[name] ?? all));

/** `mariadb --xml`, which unlike its other formats tells NULL from the text "NULL". */
export function parseXml(text: string): Result {
  let columns: string[] = [];
  const rows: Cell[][] = [];
  for (const [, body] of text.matchAll(/<row>([\s\S]*?)<\/row>/g)) {
    const fields = [...body.matchAll(/<field name="([^"]*)"(?: xsi:nil="true" \/>|>([\s\S]*?)<\/field>)/g)];
    columns = fields.map((f) => unescape(f[1]));
    rows.push(fields.map((f) => (f[2] === undefined ? null : unescape(f[2]))));
  }
  return { columns, rows };
}
