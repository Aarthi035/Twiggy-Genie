/**
 * POST /api/order/preview
 *
 * The authoritative preview. The UI calls this when it wants to show the
 * "Review & confirm" card. The MCP server re-checks the cart and issues a fresh
 * confirmation id; the host then signs the whole result into an httpOnly cookie.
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
