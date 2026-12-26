import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export type Database = NodePgDatabase<typeof schema>;

export interface DatabaseHandle {
  pool: Pool;
  db: Database;
}

export function createPool(connectionString: string): Pool {
  const pool = new Pool({ connectionString, max: 5 });
  // A dropped idle connection makes `pg` emit 'error' on the pool. With no
  // listener Node treats that as an unhandled error and the whole process
  // exits. Log it and carry on: the pool discards the dead client and opens a
  // fresh one on the next checkout, so a blip cannot take the server down.
  pool.on("error", (error: unknown) => {
    console.error("[db] idle client error", error instanceof Error ? error.message : error);
  });
  return pool;
}

export function createDatabase(connectionString: string): DatabaseHandle {
  const pool = createPool(connectionString);
  const db = drizzle(pool, { schema });
  return { pool, db };
}

export { schema };
