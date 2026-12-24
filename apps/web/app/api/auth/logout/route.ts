/**
 * POST /api/auth/logout
 *
 * Clears the session upstream and on this domain, and drops the cached MCP
 * token so a later login cannot inherit the previous user's credentials.
 */
import { NextResponse } from "next/server";
import { callApi, COOKIE, serializeCookie } from "@/lib/api";
import { cookieHeader } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(): Promise<Response> {
  const result = await callApi("/api/auth/logout", { method: "POST", cookie: await cookieHeader() });

  const response = NextResponse.json({ ok: true });
  for (const cookie of result.setCookies) response.headers.append("set-cookie", cookie);
  // Drop our own copies too (empty value + immediate expiry).
  response.headers.append("set-cookie", serializeCookie(COOKIE.mcpToken, "", { maxAgeSeconds: 0 }));
  response.headers.append("set-cookie", serializeCookie(COOKIE.pending, "", { maxAgeSeconds: 0 }));
  return response;
}
