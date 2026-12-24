/**
 * GET /api/orders/:id
 *
 * Read one order's current status through the MCP `track_order` tool.
 */
import { NextResponse } from "next/server";
import { jsonError } from "@/lib/http";
import { callMcpOnce, toolErrorCode, toolErrorMessage } from "@/lib/mcpCall";
import { readSessionCookie } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  if (!(await readSessionCookie())) return jsonError(401, "not_authenticated");

  const { id } = await context.params;
  const outcome = await callMcpOnce("track_order", { orderId: id });
  if (!outcome.ok) return jsonError(outcome.status, outcome.error, outcome.message);
  if (outcome.result.isError) {
    return jsonError(404, toolErrorCode(outcome.result), toolErrorMessage(outcome.result));
  }
  return NextResponse.json({ ok: true, order: outcome.result.data });
}
