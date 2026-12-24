import { config as loadEnv } from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
/** Repository root (the folder that contains pnpm-workspace.yaml and .env). */
export const REPO_ROOT = path.resolve(here, "../../..");
/** Folder that holds the copied dataset (restaurants.json, dishes.json, intents.json). */
export const DATA_DIR = path.join(REPO_ROOT, "data");

// Load .env from the repository root no matter which package we run from.
loadEnv({ path: path.join(REPO_ROOT, ".env") });

export interface AppConfig {
  databaseUrl: string;
  testDatabaseUrl: string | undefined;
  port: number;
  nodeEnv: string;
  isProduction: boolean;
  sessionCookieName: string;
  sessionTtlHours: number;
  mcpTokenTtlHours: number;
  rateLimitWindowMs: number;
  rateLimitMax: number;
  /** IANA zone used for restaurant opening hours (the dataset is Asia/Kolkata). */
  timezone: string;
  /** Average delivery speed, used to turn distance into travel minutes. */
  deliverySpeedKmph: number;
}

function readInt(env: Record<string, string | undefined>, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed)) throw new Error(`Environment variable ${name} must be an integer, got: ${raw}`);
  return parsed;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required. Copy .env.example to .env and fill it in.");
  }

  const nodeEnv = env.NODE_ENV ?? "development";

  return {
    databaseUrl,
    testDatabaseUrl: env.TEST_DATABASE_URL,
    port: readInt(env, "PORT", 3000),
    nodeEnv,
    isProduction: nodeEnv === "production",
    sessionCookieName: env.SESSION_COOKIE_NAME ?? "tg_session",
    sessionTtlHours: readInt(env, "SESSION_TTL_HOURS", 24 * 7),
    mcpTokenTtlHours: readInt(env, "MCP_TOKEN_TTL_HOURS", 24 * 30),
    rateLimitWindowMs: readInt(env, "RATE_LIMIT_WINDOW_MS", 60_000),
    rateLimitMax: readInt(env, "RATE_LIMIT_MAX", 1000),
    timezone: env.TIMEZONE ?? "Asia/Kolkata",
    deliverySpeedKmph: readInt(env, "DELIVERY_SPEED_KMPH", 20)
  };
}

/**
 * The connection string tests must use. Tests never touch DATABASE_URL.
 */
export function requireTestDatabaseUrl(env: Record<string, string | undefined> = process.env): string {
  const url = env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error("TEST_DATABASE_URL is required to run database tests. Add it to .env.");
  }
  return url;
}
