import { sql } from "drizzle-orm";
import type { Pool } from "pg";
import { loadConfig, requireTestDatabaseUrl, type AppConfig } from "../src/config";
import { createDatabase, type Database } from "../src/db/client";
import { runMigrations } from "../src/db/migrate";

export interface TestContext {
  db: Database;
  pool: Pool;
  config: AppConfig;
}

/**
 * Connect to TEST_DATABASE_URL only, apply migrations, and return a context.
 * Tests never read DATABASE_URL.
 */
export async function setupTestDb(): Promise<TestContext> {
  const url = requireTestDatabaseUrl();
  const { db, pool } = createDatabase(url);
  await runMigrations(db);
  // loadConfig() insists on DATABASE_URL, but tests only ever carry
  // TEST_DATABASE_URL (CI sets nothing else). Hand it the test URL so it
  // validates, then force databaseUrl to that same URL - a test can never reach
  // the real database.
  const config: AppConfig = {
    ...loadConfig({ ...process.env, DATABASE_URL: process.env.DATABASE_URL || url }),
    databaseUrl: url,
    testDatabaseUrl: url
  };
  return { db, pool, config };
}

/** Remove all rows from every application table, keeping the schema intact. */
export async function truncateAll(db: Database): Promise<void> {
  const result = (await db.execute(
    sql`select tablename from pg_tables where schemaname = 'public'`
  )) as unknown as { rows: Array<{ tablename: string }> };

  const names = result.rows.map((row) => row.tablename);
  if (names.length === 0) return;

  const list = names.map((name) => `"public"."${name}"`).join(", ");
  await db.execute(sql.raw(`truncate table ${list} restart identity cascade`));
}
