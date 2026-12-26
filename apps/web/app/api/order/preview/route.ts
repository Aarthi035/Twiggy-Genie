/**
 * POST /api/order/preview
 *
 * The authoritative preview. The UI calls this when it wants to show the
 * "Review & confirm" card. The MCP server re-checks the cart and issues a fresh
 * confirmation id; the host then signs the whole result into an httpOnly cookie.
 *
 * This is deliberately a *second* preview: the agent's own `preview_order` call
 * during a turn is informational, and its id is never placed. The id signed here
 * is the one the card shows and the one `place_order` may use, so the id the
 * customer confirms always belongs to the exact cart, total and address on the
 * card. Any change to the cart, a price or the address after this point makes the
 * server's cart hash differ and `place_order` refuses with CART_CHANGED, forcing a
 * fresh preview.
 *
 * The confirmation id never round-trips through the browser, so the browser
 * cannot pick which cart is being confirmed.
 */
import { NextResponse } from "next/server";
import { COOKIE, serializeCookie } from "@/lib/api";
import type { PendingConfirmation } from "@/lib/gate";
import { jsonError } from "@/lib/http";
import { callMcpOnce, toolErrorCode, toolErrorMessage } from "@/lib/mcpCall";
import { signPending } from "@/lib/pending";
import { readSessionCookie } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The fields of preview_order's structuredContent this route depends on. */
interface PreviewPayload {
  confirmationId: string;
  expiresAt: string;
  totalPaise: number;
  itemCount: number;
  restaurantName: string;
  overBudget: boolean;
  requiresExtraConfirmation: boolean;
  summary: string;
}

/** A 5-minute confirmation window, matching the server's TTL. */
const PREVIEW_TTL_SECONDS = 300;

export async function POST(): Promise<Response> {
  if (!(await readSessionCookie())) return jsonError(401, "not_authenticated");

  const outcome = await callMcpOnce("preview_order", {});
  if (!outcome.ok) return jsonError(outcome.status, outcome.error, outcome.message);
  if (outcome.result.isError) {
    return jsonError(409, toolErrorCode(outcome.result), toolErrorMessage(outcome.result));
  }

  const preview = outcome.result.data as PreviewPayload;
  if (!preview || typeof preview.confirmationId !== "string") {
    return jsonError(502, "bad_preview", "The preview came back malformed. Please try again.");
  }

  const pending: PendingConfirmation = {
    confirmationId: preview.confirmationId,
    shownAt: Date.now(),
    expiresAt: Number.isFinite(Date.parse(preview.expiresAt))
      ? Date.parse(preview.expiresAt)
      : Date.now() + PREVIEW_TTL_SECONDS * 1000,
    totalPaise: preview.totalPaise,
    overBudget: preview.overBudget === true,
    highValue: preview.requiresExtraConfirmation === true,
    // A freshly shown preview has recorded no confirmation yet. Over-budget and
    // over-Rs-2,000 orders need this to reach 1 before the gate will let them be
    // placed, so a single "yes" can never spend past the customer's budget.
    confirmations: 0,
    restaurantName: preview.restaurantName,
    itemCount: preview.itemCount,
    summary: preview.summary
  };

  const response = NextResponse.json({
    ok: true,
    preview,
    requiresSecondConfirmation: pending.overBudget || pending.highValue
  });
  response.headers.append(
    "set-cookie",
    serializeCookie(COOKIE.pending, signPending(pending), { maxAgeSeconds: PREVIEW_TTL_SECONDS })
  );
  return response;
}
