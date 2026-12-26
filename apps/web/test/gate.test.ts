import { describe, expect, it } from "vitest";
import { canPlaceOrder, classifyTurn, needsSecondConfirmation, type PendingConfirmation } from "../lib/gate";

describe("classifyTurn", () => {
  it("reads an unambiguous yes as a confirmation", () => {
    for (const message of ["yes", "Yes!", "ok", "okay", "sure", "go ahead", "place it", "confirm", "Checkout."]) {
      expect(classifyTurn(message)).toBe("confirm");
    }
  });

  it("treats a yes with a change as an edit, never a confirmation", () => {
    for (const message of ["Yes, but make it two", "yes change it", "ok add a coke", "sure, actually make it three"]) {
      expect(classifyTurn(message)).toBe("edit");
    }
  });

  it("treats any altering instruction as an edit", () => {
    expect(classifyTurn("add another naan")).toBe("edit");
    expect(classifyTurn("remove the drink")).toBe("edit");
  });

  it("treats everything else as a plain request", () => {
    expect(classifyTurn("get me biryani")).toBe("request");
    expect(classifyTurn("")).toBe("request");
  });
});

const NOW = 1_000_000;
const EARLIER = NOW - 60_000;

function pending(overrides: Partial<PendingConfirmation> = {}): PendingConfirmation {
  return {
    confirmationId: "conf-1",
    shownAt: EARLIER,
    expiresAt: NOW + 300_000,
    totalPaise: 34_300,
    overBudget: false,
    highValue: false,
    restaurantName: "Dosa Corner",
    itemCount: 2,
    summary: "2 x Masala Dosa",
    ...overrides
  };
}

describe("canPlaceOrder", () => {
  it("blocks when no preview has been shown", () => {
    const decision = canPlaceOrder({ pending: null, uiConfirmed: false, message: "yes", now: NOW });
    expect(decision).toMatchObject({ allow: false, code: "NO_PREVIEW" });
  });

  it("blocks a preview produced in the same turn as the confirm (the code gate)", () => {
    const decision = canPlaceOrder({
      pending: pending({ shownAt: NOW }),
      uiConfirmed: false,
      message: "yes",
      now: NOW
    });
    expect(decision).toMatchObject({ allow: false, code: "PREVIEW_SAME_TURN" });
  });

  it("blocks an expired preview", () => {
    const decision = canPlaceOrder({
      pending: pending({ expiresAt: NOW - 1 }),
      uiConfirmed: false,
      message: "yes",
      now: NOW
    });
    expect(decision).toMatchObject({ allow: false, code: "PREVIEW_EXPIRED" });
  });

  it("allows a Confirm click", () => {
    expect(canPlaceOrder({ pending: pending(), uiConfirmed: true, message: "", now: NOW })).toEqual({
      allow: true
    });
  });

  it("allows a clear yes for a preview shown earlier", () => {
    expect(canPlaceOrder({ pending: pending(), uiConfirmed: false, message: "yes", now: NOW })).toEqual({
      allow: true
    });
  });

  it("refuses to read a change as a confirmation", () => {
    const decision = canPlaceOrder({
      pending: pending(),
      uiConfirmed: false,
      message: "Yes, but make it two",
      now: NOW
    });
    expect(decision).toMatchObject({ allow: false, code: "EDIT_IS_NOT_CONFIRMATION" });
  });

  it("waits when the customer has not confirmed", () => {
    const decision = canPlaceOrder({
      pending: pending(),
      uiConfirmed: false,
      message: "what else do you have?",
      now: NOW
    });
    expect(decision).toMatchObject({ allow: false, code: "CONFIRMATION_NOT_GIVEN" });
  });

  it("needs a second confirmation for an over-budget order", () => {
    const overBudget = pending({ overBudget: true, confirmations: 0 });
    // A single "yes" or Confirm click is NOT enough for an over-budget order.
    expect(canPlaceOrder({ pending: overBudget, uiConfirmed: true, message: "", now: NOW })).toMatchObject({
      allow: false,
      code: "SECOND_CONFIRMATION_REQUIRED"
    });
    expect(canPlaceOrder({ pending: overBudget, uiConfirmed: false, message: "yes", now: NOW })).toMatchObject({
      allow: false,
      code: "SECOND_CONFIRMATION_REQUIRED"
    });
    // Only once the first confirmation has been recorded may it be placed.
    expect(canPlaceOrder({ pending: { ...overBudget, confirmations: 1 }, uiConfirmed: true, message: "", now: NOW })).toEqual({
      allow: true
    });
  });

  it("needs a second confirmation for an over-Rs-2,000 order", () => {
    const highValue = pending({ highValue: true, confirmations: 0 });
    expect(canPlaceOrder({ pending: highValue, uiConfirmed: false, message: "yes", now: NOW })).toMatchObject({
      allow: false,
      code: "SECOND_CONFIRMATION_REQUIRED"
    });
    expect(canPlaceOrder({ pending: { ...highValue, confirmations: 1 }, uiConfirmed: true, message: "", now: NOW })).toEqual({
      allow: true
    });
  });

  it("does not demand a second confirmation for an ordinary order", () => {
    expect(needsSecondConfirmation(pending())).toBe(false);
    expect(needsSecondConfirmation(pending({ overBudget: true }))).toBe(true);
    expect(needsSecondConfirmation(pending({ highValue: true }))).toBe(true);
    expect(canPlaceOrder({ pending: pending({ confirmations: 0 }), uiConfirmed: true, message: "", now: NOW })).toEqual({
      allow: true
    });
  });
});
