/**
 * Stable error codes for MCP tool results.
 *
 * Every refusal the agent can hit is one of these codes plus a next step, so a
 * host model can branch on the code instead of parsing English.
 */
export type ToolErrorCode =
  | "INVALID_INPUT"
  | "RESTAURANT_NOT_FOUND"
  | "RESTAURANT_CLOSED"
  | "DISH_NOT_FOUND"
  | "ALLERGEN_BLOCKED"
  | "UNKNOWN_ALLERGEN"
  | "DIET_BLOCKED"
  | "CART_EMPTY"
  | "CART_DIFFERENT_RESTAURANT"
  | "INVALID_QUANTITY"
  | "CONFIRMATION_NOT_FOUND"
  | "CONFIRMATION_EXPIRED"
  | "CONFIRMATION_ALREADY_USED"
  | "CART_CHANGED"
  | "OVER_BUDGET"
  | "REQUEST_LIMIT_EXCEEDED"
  | "HIGH_VALUE_CONFIRMATION_REQUIRED"
  | "ORDER_NOT_FOUND"
  | "ORDER_NOT_CANCELLABLE"
  | "INTERNAL_ERROR";

/**
 * An expected refusal. Thrown deep inside the service layer and turned into an
 * `isError: true` tool result at the edge; it is never a protocol error.
 */
export class ToolError extends Error {
  readonly code: ToolErrorCode;
  readonly nextStep: string | undefined;
  readonly details: Record<string, unknown> | undefined;

  constructor(
    code: ToolErrorCode,
    message: string,
    nextStep?: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "ToolError";
    this.code = code;
    this.nextStep = nextStep;
    this.details = details;
  }
}
