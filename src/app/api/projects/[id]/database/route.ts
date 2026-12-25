import { z } from "zod";

import { changeRow, listDatabases, listTables, query, readTable } from "@/lib/database";
import { QueryError } from "@/lib/database/sql";
import { ownCheckout } from "@/lib/runs/own-project";
import { Sandboxes } from "@/sandbox";
import { SandboxLimitError } from "@/sandbox/limit";
import { RunnerError } from "@/sandbox/placement";
import { msg } from "@/lib/i18n";

type Context = RouteContext<"/api/projects/[id]/database">;

const table = z.object({ schema: z.string().optional(), name: z.string().min(1) });
const values = z.record(z.string(), z.union([z.string(), z.number(), z.null()]));
const body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("query"), database: z.string(), sql: z.string().trim().min(1).max(20_000) }),
  z.object({ action: z.literal("update"), database: z.string(), table, key: values, set: values }),
  z.object({ action: z.literal("delete"), database: z.string(), table, key: values }),
  z.object({ action: z.literal("insert"), database: z.string(), table, set: values }),
]);

async function answer(request: Request, { params }: Context, task: (checkout: string) => Promise<unknown>) {
  const own = await ownCheckout((await params).id, request, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  try {
    await new Sandboxes().ensure(own.project.workspace);
    return Response.json((await task(own.project.workspace)) ?? {});
  } catch (error) {
    if (error instanceof QueryError) return new Response(error.message, { status: 400 });
    if (error instanceof SandboxLimitError || error instanceof RunnerError) return new Response(error.message, { status: 503 });
    console.error("Database viewer:", (error as Error).message);
    return new Response(msg("Could not reach the database."), { status: 502 });
  }
}

/** Without `database`, the databases. With it, its tables. With `table` too, a page of rows. */
export function GET(request: Request, context: Context) {
  const search = new URL(request.url).searchParams;
  const database = search.get("database");
  const name = search.get("table");
  return answer(request, context, (checkout) => {
    if (!database) return listDatabases(checkout);
    if (!name) return listTables(checkout, database);
    return readTable(checkout, database, { schema: search.get("schema") ?? undefined, name }, Number(search.get("offset")));
  });
}

export async function POST(request: Request, context: Context) {
  const input = body.safeParse(await request.json().catch(() => null));
  if (!input.success) return new Response("Invalid request", { status: 400 });
  const data = input.data;
  return answer(request, context, (checkout) =>
    data.action === "query"
      ? query(checkout, data.database, data.sql)
      : changeRow(checkout, data.database, data.table, data));
}
