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
  /**
   * Hostnames accepted in the `Host` header on `/mcp`. The MCP entry point
   * deliberately performs no validation of its own, so DNS-rebinding
   * protection lives here. Always includes the localhost names; a public
   * deployment adds its own host via `MCP_ALLOWED_HOSTS` (or the
   * `RENDER_EXTERNAL_HOSTNAME` Render sets for us).
   */
  allowedHosts: string[];
  /** Origin hostnames accepted in the `Origin` header on `/mcp`. */
  allowedOrigins: string[];
  /**
   * Run pending migrations and the idempotent seed on boot. On by default in
   * production so a redeploy never serves a stale or empty schema. Both steps
   * only ever add or upsert, so re-running them never wipes data.
   */
  bootstrapDatabase: boolean;
}

/** Hostnames that always count as local, for DNS-rebinding protection. */
const LOCAL_HOSTNAMES = ["localhost", "127.0.0.1", "[::1]"] as const;

function readInt(env: Record<string, string | undefined>, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed)) throw new Error(`Environment variable ${name} must be an integer, got: ${raw}`);
  return parsed;
}

function readBool(env: Record<string, string | undefined>, name: string, fallback: boolean): boolean {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  return ["1", "true", "yes", "on"].includes(raw.trim().toLowerCase());
}

/** Parse a comma-separated list, dropping blanks and duplicates. */
function readList(env: Record<string, string | undefined>, name: string): string[] {
  const raw = env[name];
  if (!raw) return [];
  const seen = new Set<string>();
  for (const item of raw.split(",")) {
    const value = item.trim();
    if (value !== "") seen.add(value);
  }
  return [...seen];
}

export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required. Copy .env.example to .env and fill it in.");
  }

  const nodeEnv = env.NODE_ENV ?? "development";

  // Render tells us our public hostname; MCP_ALLOWED_HOSTS adds anything else
  // (a custom domain, a tunnel). Both are merged with the localhost names.
  const renderHost = env.RENDER_EXTERNAL_HOSTNAME?.trim();
  const publicNames = renderHost ? [renderHost] : [];
  const allowedHosts = [
    ...new Set([...LOCAL_HOSTNAMES, ...readList(env, "MCP_ALLOWED_HOSTS"), ...publicNames])
  ];
  // The public host is also a legitimate Origin: a browser-based MCP client
  // reaching the service on its own domain sends it. Leaving it out makes the
  // origin guard answer 403 to the service's own address.
  const allowedOrigins = [
    ...new Set([...LOCAL_HOSTNAMES, ...readList(env, "MCP_ALLOWED_ORIGINS"), ...publicNames])
  ];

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
    deliverySpeedKmph: readInt(env, "DELIVERY_SPEED_KMPH", 20),
    allowedHosts,
    allowedOrigins,
    bootstrapDatabase: readBool(env, "RUN_DB_BOOTSTRAP", nodeEnv === "production")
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
