import { drizzle } from "drizzle-orm/node-postgres";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { Pool } from "pg";

import * as schema from "./schema";
import { msg } from "@/lib/i18n";

/** Driver-independent, so tests can run on PGlite. */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

let db: ReturnType<typeof drizzle<typeof schema>> | undefined;

/** Lazy, so `next build` needs no database. */
export function getDb() {
  if (!db) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error(msg("DATABASE_URL is not set"));
    const pool = new Pool({ connectionString, connectionTimeoutMillis: 3000 });
    pool.on("error", (error) => console.error("Postgres pool error:", error.message));
    db = drizzle(pool, { schema, casing: "snake_case" });
  }
  return db;
}
