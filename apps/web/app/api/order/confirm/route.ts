/**
 * POST /api/order/confirm
 *
 * The only path in the app that can place an order. It is reachable only when
 * the customer acts (a Confirm click in the cart panel), and it runs the gate
 * before it touches MCP:
 *
 *  - the pending confirmation must come from an earlier turn and be unexpired,
 *  - over-budget or over-Rs-2,000 orders need a second, explicit confirmation,
 *  - the acknowledgement flags are read from the host's own signed pending
 *    record, never from the request body.
 */
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { COOKIE, serializeCookie } from "@/lib/api";
import { canPlaceOrder, type PendingConfirmation } from "@/lib/gate";
import { jsonError } from "@/lib/http";
import { callMcpOnce, toolErrorCode, toolErrorMessage } from "@/lib/mcpCall";
import { signPending, verifyPending } from "@/lib/pending";
import { readSessionCookie } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function clearPending(response: NextResponse): NextResponse {
  response.headers.append("set-cookie", serializeCookie(COOKIE.pending, "", { maxAgeSeconds: 0 }));
  return response;
}

function secondConfirmationMessage(pending: PendingConfirmation): string {
  if (pending.overBudget && pending.highValue) {
    return "This order is over your saved budget and over Rs 2,000. Confirm once more to place it.";
  }
  if (pending.overBudget) return "This order is over your saved budget. Confirm once more to place it.";
  return "This order is over Rs 2,000. Confirm once more to place it.";
}

export async function POST(request: Request): Promise<Response> {
  if (!(await readSessionCookie())) return jsonError(401, "not_authenticated");

  const body = (await request.json().catch(() => ({}))) as { step?: unknown };
  const step = body?.step === "second" ? "second" : "first";

  const store = await cookies();
  const pending = verifyPending(store.get(COOKIE.pending)?.value);

  // The gate decides. A Confirm click is an explicit confirmation, so
  // `uiConfirmed` is true; everything else still has to hold.
  const now = Date.now();
  const decision = canPlaceOrder({ pending, uiConfirmed: true, message: "", now });
  if (!decision.allow || !pending) {
    // The first click on an order that needs a second, explicit confirmation is
    // not a refusal: record it on the signed pending record and ask again. The
    // counter lives in the host's own cookie, so the browser cannot skip it.
    if (decision.code === "SECOND_CONFIRMATION_REQUIRED" && step === "first") {
      const next: PendingConfirmation = { ...pending!, confirmations: (pending!.confirmations ?? 0) + 1 };
      const response = NextResponse.json({
        ok: false,
        requiresSecondConfirmation: true,
        message: secondConfirmationMessage(pending!),
        summary: pending!.summary
      });
      response.headers.append(
        "set-cookie",
        serializeCookie(COOKIE.pending, signPending(next), {
          maxAgeSeconds: Math.max(1, Math.floor((pending!.expiresAt - now) / 1000))
        })
      );
      return response;
    }
    return clearPending(jsonError(409, decision.code ?? "GATE_BLOCKED", decision.message));
  }

  const outcome = await callMcpOnce("place_order", {
    confirmationId: pending.confirmationId,
    acknowledge_over_budget: pending.overBudget,
    acknowledge_high_value: pending.highValue
  });
  if (!outcome.ok) return jsonError(outcome.status, outcome.error, outcome.message);

  if (outcome.result.isError) {
    const code = toolErrorCode(outcome.result);
    const response = jsonError(409, code, toolErrorMessage(outcome.result));
    // A dead confirmation must be re-previewed.
    if (code.startsWith("CONFIRMATION") || code === "CART_CHANGED") return clearPending(response);
    return response;
  }

  const response = NextResponse.json({ ok: true, order: outcome.result.data });
  return clearPending(response);
}
