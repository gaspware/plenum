import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

import * as schema from "./schema";

let db: NodePgDatabase<typeof schema> | undefined;

/** Lazy, so `next build` needs no database. */
export function getDb() {
  if (!db) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error("DATABASE_URL is not set");
    const pool = new Pool({ connectionString, connectionTimeoutMillis: 3000 });
    pool.on("error", (error) => console.error("Postgres pool error:", error.message));
    db = drizzle(pool, { schema, casing: "snake_case" });
  }
  return db;
}
