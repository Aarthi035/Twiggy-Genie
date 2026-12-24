/**
 * GET /api/cart
 *
 * The live cart panel reads the real server cart through the MCP `view_cart`
 * tool, so what the customer sees is the same state the agent and the checkout
 * use. Nothing is cached here.
 */
import { NextResponse } from "next/server";
import { jsonError } from "@/lib/http";
import { callMcpOnce, toolErrorCode, toolErrorMessage } from "@/lib/mcpCall";
import { readSessionCookie } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  if (!(await readSessionCookie())) return jsonError(401, "not_authenticated");

  const outcome = await callMcpOnce("view_cart", {});
  if (!outcome.ok) return jsonError(outcome.status, outcome.error, outcome.message);

  if (outcome.result.isError) {
    return jsonError(409, toolErrorCode(outcome.result), toolErrorMessage(outcome.result));
  }
  return NextResponse.json({ ok: true, cart: outcome.result.data });
}
