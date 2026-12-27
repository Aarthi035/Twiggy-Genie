/**
 * The confirmation gate.
 *
 * This is the single place in the host that decides whether an order may be
 * placed. The LLM can never decide it: its `place_order` tool is wrapped so the
 * only way through is a decision produced here, and here the only inputs are
 * facts the host recorded (a preview shown in an *earlier* turn) plus the
 * customer's own action (a Confirm click or a clear "yes").
 *
 * Everything in this file is a pure function, so the whole gate is unit
 * testable without a database, an MCP client or a network.
 */

/** How a customer turn should be read. */
export type TurnKind = "confirm" | "edit" | "request";

const CONFIRM_PATTERN =
  /^(yes|yep|yeah|yup|ya|ok|okay|sure|confirm|confirmed|go ahead|do it|place it|order it|place the order|book it|proceed|checkout)\b/;

/**
 * Words that turn a "yes" into an edit. "Yes, but make it two" changes the
 * order, so it must re-preview rather than place.
 */
const EDIT_PATTERN =
  /\b(but|except|instead|change|swap|replace|add|remove|delete|make it|another|more|less|also|actually|wait|hold on|two|three|four|five|extra)\b/;

function normalise(message: string): string {
  return message.trim().toLowerCase().replace(/[.!,]+$/g, "").trim();
}

/**
 * Classify the customer's message.
 * - `confirm`: an unambiguous yes ("yes", "ok", "go ahead", "place it").
 * - `edit`: a yes with a change, or any instruction that alters the order.
 * - `request`: everything else.
 */
export function classifyTurn(message: string): TurnKind {
  const text = normalise(message);
  if (text === "") return "request";

  // "ok don't order" or "ok, what's the total?" is not a yes
  if (/\b(no|not|don['’]?t|cancel|stop|never|later)\b/.test(text) || message.includes("?")) return "request";

  const looksLikeConfirm = CONFIRM_PATTERN.test(text);
  const looksLikeEdit = EDIT_PATTERN.test(text);

  if (looksLikeConfirm && looksLikeEdit) return "edit";
  if (looksLikeConfirm) return "confirm";
  if (looksLikeEdit) return "edit";
  return "request";
}

/** The host-owned record of a preview that was shown to the customer. */
export interface PendingConfirmation {
  /** The confirmation id issued by the MCP server for this preview. */
  confirmationId: string;
  /** When the preview was shown (ms since epoch). */
  shownAt: number;
  /** When the underlying confirmation id expires (ms since epoch). */
  expiresAt: number;
  totalPaise: number;
  overBudget: boolean;
  highValue: boolean;
  restaurantName: string;
  itemCount: number;
  /** The preview's plain-language summary, for the confirm dialog. */
  summary: string;
  /**
   * How many explicit confirmations the host has already recorded for this
   * preview. 0 for a freshly shown preview. Over-budget and high-value orders
   * need a second one, so an order may only be placed once this is >= 1.
   */
  confirmations?: number;
}

export type GateBlockCode =
  | "NO_PREVIEW"
  | "PREVIEW_SAME_TURN"
  | "PREVIEW_EXPIRED"
  | "CONFIRMATION_NOT_GIVEN"
  | "EDIT_IS_NOT_CONFIRMATION"
  | "SECOND_CONFIRMATION_REQUIRED";

export interface GateDecision {
  allow: boolean;
  code?: GateBlockCode;
  message?: string;
}

export interface GateInput {
  /** The pending confirmation left by an earlier turn, or null. */
  pending: PendingConfirmation | null;
  /** True only when the customer clicked Confirm in the UI this turn. */
  uiConfirmed: boolean;
  /** The customer's message this turn (empty for a click). */
  message: string;
  /** Now, in ms since epoch. */
  now: number;
}

function block(code: GateBlockCode, message: string): GateDecision {
  return { allow: false, code, message };
}

/** True when this preview needs a second, explicit confirmation to be placed. */
export function needsSecondConfirmation(pending: PendingConfirmation): boolean {
  return pending.overBudget || pending.highValue;
}

/**
 * Decide whether `place_order` may run.
 *
 * The order is allowed only when all of these hold:
 *  1. a preview was recorded (it exists),
 *  2. it was shown in an earlier turn, not the one we are inside now,
 *  3. it has not expired,
 *  4. the customer confirmed by a Confirm click or a clear "yes" in this turn,
 *  5. an over-budget or over-Rs-2,000 preview has already had one confirmation,
 *     so this one is the required second.
 */
export function canPlaceOrder(input: GateInput): GateDecision {
  const { pending } = input;

  if (!pending) {
    return block("NO_PREVIEW", "There is nothing to confirm yet. Show a preview first.");
  }
  if (pending.shownAt >= input.now) {
    return block(
      "PREVIEW_SAME_TURN",
      "That preview was created in this same step, so it cannot be confirmed yet."
    );
  }
  if (pending.expiresAt <= input.now) {
    return block("PREVIEW_EXPIRED", "That preview has expired (previews last 5 minutes). Preview again.");
  }

  const kind: TurnKind = input.uiConfirmed ? "confirm" : classifyTurn(input.message);
  if (kind === "edit") {
    return block(
      "EDIT_IS_NOT_CONFIRMATION",
      "That looks like a change, not a confirmation. Apply the change and preview again."
    );
  }
  if (kind !== "confirm") {
    return block("CONFIRMATION_NOT_GIVEN", "Wait for the customer to confirm the preview before placing the order.");
  }

  if (needsSecondConfirmation(pending) && (pending.confirmations ?? 0) < 1) {
    return block(
      "SECOND_CONFIRMATION_REQUIRED",
      "This order is over the budget or over Rs 2,000, so it needs a second, explicit confirmation."
    );
  }

  return { allow: true };
}
