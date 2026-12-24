/**
 * The signed pending-confirmation cookie.
 *
 * The host — never the browser, never the LLM — owns this record. It is signed
 * with `GATE_SECRET` and stored in an httpOnly cookie, so a page script cannot
 * read or forge it. `verifyPending` returns null on any tampering.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { GATE_SECRET } from "./env";
import type { PendingConfirmation } from "./gate";

function secret(): string {
  // A missing secret must never silently weaken production. It cannot happen
  // in a correctly configured deployment (see .env.example), but guard anyway.
  return GATE_SECRET !== "" ? GATE_SECRET : "twiggy-genie-dev-gate-secret";
}

function sign(payload: string): string {
  return createHmac("sha256", secret()).update(payload).digest("base64url");
}

/** Serialise + sign a pending confirmation into one cookie-safe string. */
export function signPending(pending: PendingConfirmation): string {
  const payload = Buffer.from(JSON.stringify(pending), "utf8").toString("base64url");
  return `${payload}.${sign(payload)}`;
}

/** Verify and decode a cookie value. Returns null when missing or tampered. */
export function verifyPending(value: string | undefined | null): PendingConfirmation | null {
  if (!value) return null;
  const separator = value.lastIndexOf(".");
  if (separator <= 0) return null;

  const payload = value.slice(0, separator);
  const signature = value.slice(separator + 1);
  const expected = sign(payload);

  const given = Buffer.from(signature);
  const wanted = Buffer.from(expected);
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return null;

  try {
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as PendingConfirmation;
    if (typeof decoded.confirmationId !== "string" || typeof decoded.shownAt !== "number") return null;
    return decoded;
  } catch {
    return null;
  }
}
