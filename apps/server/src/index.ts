import { systemClock } from "./clock";
import { loadConfig } from "./config";
import { createApp } from "./app";
import { createDatabase } from "./db/client";

const config = loadConfig();
const { db, pool } = createDatabase(config.databaseUrl);
const app = createApp({ db, config, clock: systemClock });

const server = app.listen(config.port, () => {
  console.log(`Twiggy Genie server listening on http://localhost:${config.port}`);
});

async function shutdown(signal: string): Promise<void> {
  console.log(`Received ${signal}, shutting down...`);
  server.close();
  await pool.end();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
