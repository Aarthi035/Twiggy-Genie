import { describe, expect, it } from "vitest";
import {
  canCancel,
  DEFAULT_LIFECYCLE_SPEED,
  deriveStatus,
  isCancelled,
  isOrderStatus,
  nextTransition,
  type OrderTimestamps
} from "../src/lifecycle";

const placedAt = new Date("2026-12-24T12:00:00Z");
const at = (seconds: number): Date => new Date(placedAt.getTime() + seconds * 1000);

function order(partial: Partial<OrderTimestamps> = {}): OrderTimestamps {
  return { placedAt, ...partial };
}

describe("deriveStatus", () => {
  it("walks PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED", () => {
    expect(deriveStatus(order(), at(0))).toBe("PLACED");
    expect(deriveStatus(order(), at(60))).toBe("ACCEPTED");
    expect(deriveStatus(order(), at(3 * 60))).toBe("PREPARING");
    expect(deriveStatus(order(), at(12 * 60))).toBe("OUT_FOR_DELIVERY");
    expect(deriveStatus(order(), at(30 * 60))).toBe("DELIVERED");
  });

  it("stays DELIVERED after the final stage", () => {
    expect(deriveStatus(order(), at(60 * 60))).toBe("DELIVERED");
  });

  it("honours stored timestamps so the status survives a restart", () => {
    // The app restarted and stamped PREPARING even though only 90s have passed.
    expect(deriveStatus(order({ preparingAt: at(90) }), at(90))).toBe("PREPARING");
    expect(deriveStatus(order({ deliveredAt: at(5) }), at(10))).toBe("DELIVERED");
  });

  it("accepts a custom, faster pace for tests", () => {
    const fast = { ...DEFAULT_LIFECYCLE_SPEED, acceptedAfterMs: 1000, preparingAfterMs: 2000 };
    expect(deriveStatus(order(), at(0), fast)).toBe("PLACED");
    expect(deriveStatus(order(), at(1), fast)).toBe("ACCEPTED");
    expect(deriveStatus(order(), at(2), fast)).toBe("PREPARING");
  });
});

describe("cancellation window", () => {
  it("cancels only while PLACED or ACCEPTED", () => {
    expect(canCancel(order(), at(0))).toBe(true);
    expect(canCancel(order(), at(60))).toBe(true);
    expect(canCancel(order(), at(3 * 60))).toBe(false);
    expect(canCancel(order(), at(12 * 60))).toBe(false);
  });

  it("cannot cancel an already cancelled order", () => {
    expect(isCancelled(order({ cancelledAt: at(5) }))).toBe(true);
    expect(canCancel(order({ cancelledAt: at(5) }), at(10))).toBe(false);
  });
});

describe("status helpers", () => {
  it("validates status strings", () => {
    expect(isOrderStatus("PREPARING")).toBe(true);
    expect(isOrderStatus("COOKING")).toBe(false);
  });

  it("knows the next stage", () => {
    expect(nextTransition("PLACED")).toBe("ACCEPTED");
    expect(nextTransition("OUT_FOR_DELIVERY")).toBe("DELIVERED");
    expect(nextTransition("DELIVERED")).toBeNull();
  });
});
