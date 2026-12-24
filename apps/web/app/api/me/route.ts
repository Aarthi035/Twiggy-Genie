/**
 * GET /api/me
 *
 * Reports the signed-in user (from the API, using the forwarded session cookie)
 * and makes sure a per-user MCP token exists. Minting it here, on first load,
 * means the chat route can rely on the token cookie being present.
 */
import { NextResponse } from "next/server";
import { callApi } from "@/lib/api";
import { jsonError } from "@/lib/http";
import { cookieHeader, ensureMcpToken } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const me = await callApi("/api/auth/me", { method: "GET", cookie: await cookieHeader() });
  if (me.status !== 200) return jsonError(401, "not_authenticated");

  const { setCookie } = await ensureMcpToken();

  const response = NextResponse.json(me.body ?? { user: null });
  if (setCookie) response.headers.append("set-cookie", setCookie);
  return response;
}
