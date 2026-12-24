import { systemClock } from "./clock";
import { loadConfig } from "./config";
import { createApp } from "./app";
import { createDatabase } from "./db/client";
import { runMigrations } from "./db/migrate";
import { seedDatabase } from "./seed";

const config = loadConfig();
const { db, pool } = createDatabase(config.databaseUrl);

// On a real deployment, bring the schema and the seed dataset up to date before
// we accept traffic. Both steps are idempotent — migrations only add what is
// missing and the seed upserts by primary key — so a redeploy never wipes
// existing data. In development this is skipped for a fast start; run
// `pnpm db:migrate` and `pnpm seed` yourself.
if (config.bootstrapDatabase) {
  await runMigrations(db);
  const counts = await seedDatabase(db);
  console.log(`Database ready: ${counts.restaurants} restaurants, ${counts.dishes} dishes.`);
}

// The clock is the real system clock outside tests, so opening hours, ETAs and
// order status follow actual time in production.
const app = createApp({ db, config, clock: systemClock });

const server = app.listen(config.port, () => {
  console.log(`Twiggy Genie server listening on port ${config.port}`);
});

async function shutdown(signal: string): Promise<void> {
  console.log(`Received ${signal}, shutting down...`);
  server.close();
  await pool.end();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
