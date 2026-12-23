import { defineConfig } from "drizzle-kit";
import { loadConfig } from "./src/config";

const config = loadConfig();

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: config.databaseUrl
  },
  strict: true,
  verbose: true
});
