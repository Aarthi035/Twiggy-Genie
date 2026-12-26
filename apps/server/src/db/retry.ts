/**
 * Bounded retries for transient connection failures.
 *
 * A dropped TCP connection to Postgres (or a momentary DNS/network blip) is not
 * the customer's fault and is usually gone a moment later. Read-only operations
 * are safe to repeat, so they retry a couple of times. Anything that could
 * change state (placing or cancelling an order, adding to the cart, issuing a
 * confirmation) must NEVER be retried blindly — a retry could double an order.
 * Callers opt in per operation; this module only classifies and loops.
 */
import { setTimeout as sleep } from "node:timers/promises";

/** `pg`/libpq SQLSTATEs and Node socket codes that mean "try again". */
const TRANSIENT_CODES = new Set([
  // Node.js socket errors
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EPIPE",
  "EHOSTUNREACH",
  "ENETUNREACH",
  // Postgres: connection exceptions / admin shutdown / too many clients
  "08000",
  "08001",
  "08003",
  "08004",
  "08006",
  "53300",
  "57P01",
  "57P02",
  "57P03"
]);

const TRANSIENT_TEXTS = [
  "connection terminated",
  "connection reset",
  "socket hang up",
  "server closed the connection",
  "econnreset",
  "etimedout",
  "enotfound",
  "eai_again",
  "fetch failed",
  "network error",
  "cannot connect to api",
  "the connection is closed"
];

/**
 * True when an error looks like a transient connection problem rather than a
 * logic refusal. A `ToolError` (e.g. ALLERGEN_BLOCKED) is never transient.
 */
export function isTransientConnectionError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;

  const code = (error as { code?: unknown }).code;
  if (typeof code === "string" && TRANSIENT_CODES.has(code)) return true;

  const message = (error as { message?: unknown }).message;
  if (typeof message === "string") {
    const text = message.toLowerCase();
    if (TRANSIENT_TEXTS.some((needle) => text.includes(needle))) return true;
  }

  // The AI SDK's `AI_RetryError` (`reason: "maxRetriesExceeded"`) is only ever
  // thrown after it has already retried a `isRetryable` error — a dropped
  // connection, a 5xx or a rate limit — so the failure is the network, not the
  // agent. (`errorNotRetryable` means the opposite and is left alone.)
  if ((error as { reason?: unknown }).reason === "maxRetriesExceeded") return true;

  // `fetch` throws an AggregateError whose `errors` holds the real cause; the
  // AI SDK's retry error keeps the same list plus a `lastError` shortcut.
  const errors = (error as { errors?: unknown }).errors;
  if (Array.isArray(errors) && errors.some((nested) => isTransientConnectionError(nested))) {
    return true;
  }
  const lastError = (error as { lastError?: unknown }).lastError;
  if (lastError && lastError !== error && isTransientConnectionError(lastError)) return true;

  const cause = (error as { cause?: unknown }).cause;
  if (cause && cause !== error) return isTransientConnectionError(cause);

  return false;
}

export interface RetryOptions {
  /** Total attempts, including the first. Defaults to 3. */
  attempts?: number;
  /** Base backoff in ms; doubles each retry. Defaults to 50 ms. */
  baseDelayMs?: number;
}

/**
 * Run `fn`, retrying only transient connection failures with exponential
 * backoff. Any other error (including a domain refusal) is thrown immediately,
 * so this can never mask a real decision.
 */
export async function withRetry<T>(fn: () => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const attempts = Math.max(1, options.attempts ?? 3);
  const baseDelayMs = Math.max(0, options.baseDelayMs ?? 50);

  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (attempt === attempts || !isTransientConnectionError(error)) throw error;
      await sleep(baseDelayMs * 2 ** (attempt - 1));
    }
  }
  throw lastError;
}
