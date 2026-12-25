/**
 * The database viewer. SQLite files are read by a script in the sandbox, PostgreSQL and MariaDB by
 * the client in their own service container. Everything read here is untrusted project content.
 */
import { isServiceId, SERVICES } from "@/lib/environment/catalog";
import { Sandboxes } from "@/sandbox";
import { sandboxConfig } from "@/sandbox/config";
import { environmentOf, serviceNames } from "@/sandbox/environment";
import { withWriteLock } from "@/sandbox/lock";
import { dockerFor } from "@/sandbox/placement";

import { type Change, changeSql, type Engine, identifier, literal, MAX_CELL, parseCsv, parseXml, QueryError, type Result, shown, type Table, tableName } from "./sql";
import { msg } from "@/lib/i18n";

const PAGE = 50;
/** Rows kept of a query the user typed. */
const MAX_ROWS = 200;
const MAX_OUTPUT = 2 * 1024 * 1024;
const SECONDS = 15;
const NULL = "\u0001NULL";

/** Runs one statement with `node:sqlite`. Numbers stay numbers, so that a key matches its row again. */
export const SQLITE = `const {DatabaseSync}=require("node:sqlite");
const q=JSON.parse(process.argv[1]);
try{
const db=new DatabaseSync(q.file);db.exec("PRAGMA busy_timeout=5000");
const s=db.prepare(q.sql);
if(q.sql.slice(q.sql.indexOf(s.sourceSQL)+s.sourceSQL.length).replace(/--.*|\\/\\*[\\s\\S]*?\\*\\/|[\\s;]/g,""))throw new Error("Run one statement at a time");
s.setReadBigInts(true);
const cell=v=>typeof v==="bigint"?(Number.isSafeInteger(Number(v))?Number(v):String(v)):v instanceof Uint8Array?{cut:"<binary, "+v.length+" bytes>"}:typeof v==="string"&&v.length>q.cell?{cut:v.slice(0,q.cell)+"…"}:v;
const columns=s.columns().map(c=>c.name),rows=[];
let changes;
if(columns.length){for(const r of s.iterate()){rows.push(columns.map(c=>cell(r[c])));if(rows.length>=q.rows)break}}
else changes=Number(s.run().changes);
process.stdout.write(JSON.stringify({columns,rows,changes}))
}catch(e){process.stderr.write(e.message);process.exit(1)}`;

export type Database = { id: string; label: string };

const sandbox = () => new Sandboxes();

const FIND = ["find", ".", "-maxdepth", "6", "(", "-name", "node_modules", "-o", "-name", ".git", "-o", "-name", "vendor", ")",
  "-prune", "-o", "-type", "f", "(", "-name", "*.db", "-o", "-name", "*.sqlite", "-o", "-name", "*.sqlite3", ")", "-print"];

/** The project's services, and the SQLite files in the checkout. */
export async function listDatabases(checkout: string): Promise<Database[]> {
  const { services } = await environmentOf(checkout);
  const found = await sandbox().exec(checkout, FIND, { timeoutSeconds: SECONDS });
  const files = found.stdout.toString().split("\n").filter(Boolean).map((f) => f.replace(/^\.\//, "")).sort().slice(0, 100);
  return [
    ...services.filter((id) => id !== "redis").map((id) => ({ id: id as string, label: SERVICES[id].label })),
    ...files.map((file) => ({ id: `sqlite:${file}`, label: file })),
  ];
}

type Target = { engine: Engine; run: (sql: string, rows: number) => Promise<Result> };

/** Only a database that `listDatabases` names can be opened. */
async function open(checkout: string, id: string): Promise<Target> {
  if (!(await listDatabases(checkout)).some((d) => d.id === id)) throw new QueryError(msg("There is no such database"));
  if (id.startsWith("sqlite:")) {
    const file = id.slice("sqlite:".length);
    return {
      engine: "sqlite",
      run: async (sql, rows) => {
        const result = await withWriteLock(checkout, () => sandbox().exec(checkout, ["node", "--no-warnings", "-e", SQLITE,
          JSON.stringify({ file, sql, rows, cell: MAX_CELL })], {
          timeoutSeconds: SECONDS, maxOutputBytes: MAX_OUTPUT,
        }));
        check(result);
        return JSON.parse(result.stdout.toString()) as Result;
      },
    };
  }
  if (!isServiceId(id) || id === "redis") throw new QueryError(msg("There is no such database"));
  const postgres = id === "postgres";
  const command = postgres
    ? { Cmd: ["psql", "-h", "127.0.0.1", "-U", "app", "-d", "app", "--csv", "-q", "-v", "ON_ERROR_STOP=1", "-P", `null=${NULL}`, "-c"],
      Env: ["PGPASSWORD=app", `PGOPTIONS=-c statement_timeout=${SECONDS}s`] }
    : { Cmd: ["mariadb", "-h127.0.0.1", "-uapp", "--default-character-set=utf8mb4", "--binary-as-hex", "--xml", "--sandbox",
      `--init-command=SET SESSION max_statement_time=${SECONDS}`, "app", "-e"], Env: ["MYSQL_PWD=app"] };
  return {
    engine: id,
    run: async (sql, rows) => {
      // As an argument: an exec's stdin is never closed. A leading backslash would be a command to psql itself.
      if (sql.trimStart().startsWith("\\")) throw new QueryError(msg("Only SQL is run here"));
      const exec = { ...command, Cmd: [...command.Cmd, sql] };
      const result = await (await dockerFor(checkout, sandboxConfig())).exec(serviceNames(id, checkout).container, exec, {
        maxOutputBytes: MAX_OUTPUT, signal: AbortSignal.timeout((SECONDS + 10) * 1000),
      });
      check(result);
      const read = postgres ? parseCsv(result.stdout.toString(), NULL) : parseXml(result.stdout.toString());
      return { columns: read.columns, rows: read.rows.slice(0, rows).map((row) => row.map(shown)) };
    },
  };
}

function check({ exitCode, stderr, truncated }: { exitCode: number; stderr: Buffer; truncated: boolean }) {
  if (truncated) throw new QueryError(msg("The answer is too large. Add a LIMIT or pick fewer columns."));
  if (exitCode !== 0) throw new QueryError(stderr.toString().trim().slice(0, 2_000) || msg("The query did not finish in time"));
}

const TABLES: Record<Engine, string> = {
  sqlite: "SELECT NULL, name FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name",
  postgres: "SELECT table_schema, table_name FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY 1, 2",
  mariadb: "SELECT NULL, table_name FROM information_schema.tables WHERE table_schema = DATABASE() ORDER BY table_name",
};

export async function listTables(checkout: string, database: string): Promise<Table[]> {
  const target = await open(checkout, database);
  const { rows } = await target.run(TABLES[target.engine], 1_000);
  return rows.map(([schema, name]) => ({ schema: schema === null ? undefined : String(schema), name: String(name) }));
}

/** The table's columns, each with whether it is part of the primary key. */
async function columnsOf({ engine, run }: Target, table: Table) {
  const sql = {
    sqlite: `SELECT name, pk > 0 FROM pragma_table_info(${literal(engine, table.name)})`,
    postgres: `SELECT a.attname, (i.indexrelid IS NOT NULL)::int FROM pg_attribute a LEFT JOIN pg_index i
      ON i.indrelid = a.attrelid AND i.indisprimary AND a.attnum = ANY(i.indkey)
      WHERE a.attrelid = ${literal(engine, tableName(engine, table))}::regclass AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`,
    mariadb: `SELECT column_name, column_key = 'PRI' FROM information_schema.columns
      WHERE table_schema = DATABASE() AND table_name = ${literal(engine, table.name)} ORDER BY ordinal_position`,
  }[engine];
  const { rows } = await run(sql, 2_000);
  return rows.map(([name, key]) => ({ name: String(name), key: Number(key) === 1 }));
}

export type Page = { columns: { name: string; key: boolean }[]; rows: Result["rows"]; more: boolean };

export async function readTable(checkout: string, database: string, table: Table, offset: number): Promise<Page> {
  const target = await open(checkout, database);
  const columns = await columnsOf(target, table);
  const order = columns.filter((c) => c.key).map((c) => identifier(target.engine, c.name)).join(", ");
  const { rows } = await target.run(
    `SELECT * FROM ${tableName(target.engine, table)}${order && ` ORDER BY ${order}`} LIMIT ${PAGE + 1} OFFSET ${Math.max(0, Math.trunc(offset) || 0)}`,
    PAGE + 1,
  );
  return { columns, rows: rows.slice(0, PAGE), more: rows.length > PAGE };
}

export async function changeRow(checkout: string, database: string, table: Table, change: Change) {
  const target = await open(checkout, database);
  await target.run(changeSql(target.engine, table, change), 1);
}

export async function query(checkout: string, database: string, sql: string) {
  const target = await open(checkout, database);
  return target.run(sql, MAX_ROWS);
}
