"use client";

import { useCallback, useEffect, useState } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import type { Database, Page } from "@/lib/database";
import type { Cell, Result, Table, Values } from "@/lib/database/sql";
import { problem } from "@/lib/ui/problem";
import { scoped } from "@/lib/ui/scope";

const select = "bg-background min-w-0 rounded-md border p-1";
const label = (cell: Cell) => (cell === null ? "NULL" : typeof cell === "object" ? cell.cut : String(cell));

/** Cells are database content: they are only ever shown as text. */
function Grid({ columns, rows, onCell, onDelete }: {
  columns: string[]; rows: Cell[][]; onCell?: (row: number, column: number) => void; onDelete?: (row: number) => void;
}) {
  const tr = useT();
  return (
    <div className="bg-card max-w-full overflow-auto rounded-lg border">
      <table className="w-full text-left font-mono text-xs">
        <thead>
          <tr className="border-b">
            {columns.map((name, i) => <th key={i} className="px-2 py-1.5 font-semibold whitespace-nowrap">{name}</th>)}
            {onDelete && <th><span className="sr-only"><T k="Delete" /></span></th>}
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((row, r) => (
            <tr key={r}>
              {row.map((cell, c) => (
                <td key={c} className="max-w-64 truncate px-2 py-1">
                  {onCell && !(cell !== null && typeof cell === "object") ? (
                    <button type="button" title={tr("Edit")} className={`hover:bg-muted block w-full truncate text-left ${cell === null ? "text-muted-foreground" : ""}`} onClick={() => onCell(r, c)}>
                      {label(cell) || "\u00a0"}
                    </button>
                  ) : <span className={cell === null ? "text-muted-foreground" : ""} title={label(cell).slice(0, 500)}>{label(cell)}</span>}
                </td>
              ))}
              {onDelete && <td className="px-2"><button type="button" className="text-destructive underline" onClick={() => onDelete(r)}><T k="Delete" /></button></td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A value being typed, or a new row. An empty field of a new row is left to the database. */
type Editing = { row: number; column: number; value: string; isNull: boolean } | { added: Record<string, string> };

export function DatabasePanel({ projectId, scope, active }: { projectId: string; scope: string; active: boolean }) {
  const tr = useT();
  const url = scoped(`/api/projects/${projectId}/database`, scope);
  const [databases, setDatabases] = useState<Database[]>();
  const [database, setDatabase] = useState("");
  const [tables, setTables] = useState<Table[]>([]);
  const [table, setTable] = useState<Table>();
  const [page, setPage] = useState<Page>();
  const [offset, setOffset] = useState(0);
  const [editing, setEditing] = useState<Editing>();
  const [sql, setSql] = useState("");
  const [result, setResult] = useState<Result>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const call = useCallback(async <T,>(params: Record<string, string>, body?: object): Promise<T | undefined> => {
    const search = new URLSearchParams(params).toString();
    const address = search ? `${url}${url.includes("?") ? "&" : "?"}${search}` : url;
    setBusy(true);
    const response = await fetch(address, body && {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    }).catch(() => null);
    const value = response?.ok ? ((await response.json()) as T) : undefined;
    setError(value === undefined ? await problem(response, tr("Could not read the database")) : "");
    setBusy(false);
    return value;
  }, [url, tr]);

  const showRows = useCallback(async (db: string, next: Table, from: number) => {
    setEditing(undefined);
    setOffset(from);
    setPage(await call<Page>({ database: db, table: next.name, offset: String(from), ...(next.schema && { schema: next.schema }) }));
  }, [call]);

  const pickDatabase = useCallback(async (id: string) => {
    setDatabase(id);
    setTable(undefined);
    setPage(undefined);
    setResult(undefined);
    setTables((id && (await call<Table[]>({ database: id }))) || []);
  }, [call]);

  const refresh = useCallback(async () => {
    const found = await call<Database[]>({});
    if (!found) return;
    setDatabases(found);
    if (!found.some((d) => d.id === database)) await pickDatabase(found[0]?.id ?? "");
    else if (table) await showRows(database, table, offset);
    else await pickDatabase(database);
  }, [call, database, table, offset, pickDatabase, showRows]);

  // Looked up when the tab is first opened. Opening a database starts the sandbox.
  useEffect(() => {
    if (active && !databases && !busy && !error) void Promise.resolve().then(refresh);
  }, [active, databases, busy, error, refresh]);

  const keyOf = (row: number): Values | null => {
    const entries = page!.columns.flatMap((c, i) => (c.key ? [[c.name, page!.rows[row][i]] as const] : []));
    return entries.length && entries.every(([, v]) => v === null || typeof v !== "object") ? (Object.fromEntries(entries) as Values) : null;
  };

  const change = async (body: object) => {
    if (await call({}, { database, table, ...body })) await showRows(database, table!, offset);
  };

  const save = async () => {
    if (!editing) return;
    if ("added" in editing) return change({ action: "insert", set: Object.fromEntries(Object.entries(editing.added).filter(([, v]) => v !== "")) });
    const key = keyOf(editing.row);
    if (!key) return setError(tr("This row has no primary key to find it by: change it with SQL."));
    await change({ action: "update", key, set: { [page!.columns[editing.column].name]: editing.isNull ? null : editing.value } });
  };

  const remove = async (row: number) => {
    const key = keyOf(row);
    if (!key) return setError(tr("This row has no primary key to find it by: delete it with SQL."));
    if (window.confirm(tr("Delete the row {a0}?", { a0: Object.entries(key).map(([k, v]) => `${k} = ${v}`).join(", ") }))) await change({ action: "delete", key });
  };

  const run = async () => {
    const next = await call<Result>({}, { action: "query", database, sql });
    setResult(next);
    if (next && table) await showRows(database, table, offset);
  };

  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        {Boolean(databases?.length) && (
          <>
            <select aria-label={tr("Database")} className={select} value={database} onChange={(e) => void pickDatabase(e.target.value)}>
              {databases?.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
            </select>
            <select
              aria-label={tr("Table")} className={select} value={table ? tables.findIndex((t) => t.name === table.name && t.schema === table.schema) : ""}
              onChange={(e) => {
                const next = tables[Number(e.target.value)];
                setTable(next);
                setPage(undefined);
                void showRows(database, next, 0);
              }}
            >
              <option value="" disabled>{tables.length ? <T k={"Pick a table"} /> : <T k={"No tables"} />}</option>
              {tables.map((t, i) => <option key={i} value={i}>{t.schema && t.schema !== "public" ? `${t.schema}.` : ""}{t.name}</option>)}
            </select>
          </>
        )}
        <Button type="button" size="sm" variant="outline" className="ml-auto" disabled={busy} onClick={() => void refresh()}><T k="Refresh" /></Button>
      </div>
      {error && <p role="alert" className="text-destructive font-mono text-xs whitespace-pre-wrap">{tr(error)}</p>}
      {databases && !databases.length && (
        <p className="text-muted-foreground"><T k="No database found. Add PostgreSQL or MariaDB in the project settings, or create a .db or .sqlite file." /></p>
      )}
      {page && (
        <>
          <Grid
            columns={page.columns.map((c) => c.name)} rows={page.rows}
            onCell={page.columns.some((c) => c.key) ? (row, column) => {
              const cell = page.rows[row][column] as string | number | null;
              setEditing({ row, column, value: String(cell ?? ""), isNull: cell === null });
            } : undefined}
            onDelete={page.columns.some((c) => c.key) ? (row) => void remove(row) : undefined}
          />
          {editing && (
            <form className="bg-card space-y-2 rounded-lg border p-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
              {"added" in editing ? page.columns.map((c) => (
                <label key={c.name} className="block">
                  {c.name}
                  <input className={`${select} block w-full`} value={editing.added[c.name] ?? ""} placeholder={tr("Default")}
                    onChange={(e) => setEditing({ added: { ...editing.added, [c.name]: e.target.value } })} />
                </label>
              )) : (
                <>
                  <label className="block">
                    {page.columns[editing.column]?.name}
                    <textarea className={`${select} block w-full font-mono`} rows={3} disabled={editing.isNull} value={editing.value}
                      onChange={(e) => setEditing({ ...editing, value: e.target.value })} />
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={editing.isNull} onChange={(e) => setEditing({ ...editing, isNull: e.target.checked })} />
                    <T k="NULL" />
                  </label>
                </>
              )}
              <div className="flex gap-2">
                <Button type="submit" size="sm" disabled={busy}><T k="Save" /></Button>
                <Button type="button" size="sm" variant="outline" onClick={() => setEditing(undefined)}><T k="Cancel" /></Button>
              </div>
            </form>
          )}
          <div className="flex items-center gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => setEditing({ added: {} })}><T k="Add row" /></Button>
            <span className="text-muted-foreground ml-auto">
              {page.rows.length ? tr("Rows {a0}–{a1}", { a0: offset + 1, a1: offset + page.rows.length }) : <T k={"No rows"} />}
            </span>
            <Button type="button" size="sm" variant="outline" disabled={busy || !offset} onClick={() => void showRows(database, table!, Math.max(0, offset - 50))}><T k="Previous" /></Button>
            <Button type="button" size="sm" variant="outline" disabled={busy || !page.more} onClick={() => void showRows(database, table!, offset + 50)}><T k="Next" /></Button>
          </div>
        </>
      )}
      {database && (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void run(); }}>
          <textarea
            aria-label={tr("SQL")} className={`${select} block w-full font-mono text-xs`} rows={3} value={sql} placeholder={tr("SELECT …")}
            onChange={(e) => setSql(e.target.value)}
          />
          <Button type="submit" size="sm" variant="outline" disabled={busy || !sql.trim()}><T k="Run SQL" /></Button>
        </form>
      )}
      {result && (result.columns.length
        ? <Grid columns={result.columns} rows={result.rows} />
        : <p role="status" className="text-muted-foreground"><T k="Done.{a0}" v={{ a0: result.changes !== undefined && tr(" {changes} rows changed.", { changes: result.changes }) }} /></p>)}
    </div>
  );
}
