/**
 * Server-side environment.
 *
 * Imported only from Route Handlers and server helpers. Nothing here is read in
 * a Client Component, so no secret can reach the browser bundle.
 */

/** Base URL of the Twiggy API + MCP server (Render). No trailing slash. */
export const API_URL = (
  process.env.API_URL ??
  process.env.NEXT_PUBLIC_API_URL ??
  "http://localhost:3000"
).replace(/\/+$/, "");

/** "google" (Gemini) or "groq". */
export const LLM_PROVIDER = (process.env.LLM_PROVIDER ?? "google").trim().toLowerCase();

/** Model id for the chosen provider. */
export const LLM_MODEL =
  process.env.LLM_MODEL?.trim() ||
  (LLM_PROVIDER === "groq" ? "llama-3.3-70b-versatile" : "gemini-3.1-flash-lite");

/** Secret that signs the confirmation-gate cookie. Required in production. */
export const GATE_SECRET = process.env.GATE_SECRET?.trim() ?? "";

export const IS_PRODUCTION = process.env.NODE_ENV === "production";

/** Cookie names owned by the web app. */
export const COOKIE = {
  /** Session cookie mirrored from the API via the proxy. */
  session: "tg_session",
  /** The per-user MCP bearer token Genie uses to reach /mcp. */
  mcpToken: "tg_mcp",
  /** The signed, host-owned pending confirmation. Never readable by JS. */
  pending: "tg_pending"
} as const;

/** Read an LLM key for the configured provider, or null when it is missing. */
export function llmApiKey(): { key: string | null; envName: string } {
  if (LLM_PROVIDER === "groq") {
    return { key: process.env.GROQ_API_KEY?.trim() || null, envName: "GROQ_API_KEY" };
  }
  return {
    key: (process.env.GOOGLE_API_KEY ?? process.env.GOOGLE_GENERATIVE_AI_API_KEY)?.trim() || null,
    envName: "GOOGLE_API_KEY"
  };
}
