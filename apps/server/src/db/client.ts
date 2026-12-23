import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export type Database = NodePgDatabase<typeof schema>;

export interface DatabaseHandle {
  pool: Pool;
  db: Database;
}

export function createPool(connectionString: string): Pool {
  return new Pool({ connectionString, max: 5 });
}

export function createDatabase(connectionString: string): DatabaseHandle {
  const pool = createPool(connectionString);
  const db = drizzle(pool, { schema });
  return { pool, db };
}

export { schema };
