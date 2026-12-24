import { describe, expect, it } from "vitest";
import { signPending, verifyPending } from "../lib/pending";
import type { PendingConfirmation } from "../lib/gate";

const RECORD: PendingConfirmation = {
  confirmationId: "conf-abc",
  shownAt: 1_000,
  expiresAt: 301_000,
  totalPaise: 34_300,
  overBudget: true,
  highValue: false,
  restaurantName: "Dosa Corner",
  itemCount: 2,
  summary: "2 x Masala Dosa"
};

describe("signed pending cookie", () => {
  it("round-trips a signed record", () => {
    const value = signPending(RECORD);
    expect(verifyPending(value)).toEqual(RECORD);
  });

  it("returns null for a missing value", () => {
    expect(verifyPending(undefined)).toBeNull();
    expect(verifyPending(null)).toBeNull();
    expect(verifyPending("")).toBeNull();
  });

  it("returns null when the payload is tampered with", () => {
    const value = signPending(RECORD);
    const [payload, signature] = value.split(".");
    const forged = Buffer.from(
      JSON.stringify({ ...RECORD, totalPaise: 1, overBudget: false }),
      "utf8"
    ).toString("base64url");
    expect(verifyPending(`${forged}.${signature}`)).not.toEqual(RECORD);
    expect(verifyPending(`${forged}.${signature}`)).toBeNull();
    // Sanity: the original still verifies.
    expect(verifyPending(`${payload}.${signature}`)).toEqual(RECORD);
  });

  it("returns null when the signature is tampered with", () => {
    const value = signPending(RECORD);
    const [payload] = value.split(".");
    expect(verifyPending(`${payload}.not-the-real-signature`)).toBeNull();
  });
});
