/**
 * Session helpers for Route Handlers.
 *
 * Reads the visitor's cookies and, when Genie needs to act on their behalf,
 * makes sure a per-user MCP bearer token exists. The token is minted through
 * the API using the session cookie (the API owns token issuance) and is kept in
 * an httpOnly cookie so it survives across requests.
 */
import { cookies } from "next/headers";
import { callApi, serializeCookie } from "./api";
import { COOKIE } from "./env";

/** The raw `Cookie` header of the current request, or "". */
export async function cookieHeader(): Promise<string> {
  const store = await cookies();
  return store
    .getAll()
    .map((cookie) => `${cookie.name}=${encodeURIComponent(cookie.value)}`)
    .join("; ");
}

export async function readSessionCookie(): Promise<string | null> {
  const store = await cookies();
  return store.get(COOKIE.session)?.value ?? null;
}

/** MCP token TTL, in seconds, mirrored from the API default (30 days). */
const MCP_TOKEN_MAX_AGE = 60 * 60 * 24 * 30;

export interface EnsuredToken {
  token: string | null;
  /** A `Set-Cookie` value to attach when a token had to be minted. */
  setCookie: string | null;
}

/**
 * Return the user's MCP bearer token, minting and caching one on first use.
 * Returns `token: null` when the session is not valid upstream.
 */
export async function ensureMcpToken(): Promise<EnsuredToken> {
  const store = await cookies();
  const existing = store.get(COOKIE.mcpToken)?.value;
  if (existing) return { token: existing, setCookie: null };

  const issued = await callApi("/api/auth/mcp-tokens", {
    method: "POST",
    cookie: store
      .getAll()
      .map((cookie) => `${cookie.name}=${encodeURIComponent(cookie.value)}`)
      .join("; "),
    json: { label: "genie-web" }
  });

  if (issued.status !== 201) return { token: null, setCookie: null };
  const token = (issued.body as { token?: string } | null)?.token;
  if (!token) return { token: null, setCookie: null };

  return {
    token,
    setCookie: serializeCookie(COOKIE.mcpToken, token, { maxAgeSeconds: MCP_TOKEN_MAX_AGE })
  };
}
