/**
 * GET  /api/auth/mcp-tokens  - list this user's tokens (no secret)
 * POST /api/auth/mcp-tokens  - mint a fresh token (returned exactly once)
 *
 * Both forward the session cookie upstream; the API does the auth and the
 * hashing, and this proxy only echoes the result.
 */
import { callApi } from "@/lib/api";
import { fromUpstream } from "@/lib/http";
import { cookieHeader } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const result = await callApi("/api/auth/mcp-tokens", { method: "GET", cookie: await cookieHeader() });
  return fromUpstream(result);
}

export async function POST(request: Request): Promise<Response> {
  const payload = await request.json().catch(() => ({}));
  const result = await callApi("/api/auth/mcp-tokens", {
    method: "POST",
    cookie: await cookieHeader(),
    json: payload
  });
  return fromUpstream(result);
}
