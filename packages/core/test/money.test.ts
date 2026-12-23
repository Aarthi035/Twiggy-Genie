import { describe, expect, it } from "vitest";
import { formatPaise, lineTotalPaise, paiseToRupees, rupeesToPaise, sumPaise } from "../src/money";

describe("money", () => {
  it("converts rupees to integer paise, rounding to the nearest paise", () => {
    expect(rupeesToPaise(343)).toBe(34300);
    expect(rupeesToPaise(92.5)).toBe(9250);
    expect(rupeesToPaise(0.01)).toBe(1);
    // The spec mandates Math.round(price * 100). 1.005 is not exactly
    // representable (1.005 * 100 === 100.49999999999999), so it rounds to 100.
    expect(rupeesToPaise(1.005)).toBe(100);
    expect(rupeesToPaise(1.006)).toBe(101);
    expect(rupeesToPaise(1.004)).toBe(100);
  });

  it("rejects non-finite input", () => {
    expect(() => rupeesToPaise(Number.NaN)).toThrow(RangeError);
    expect(() => rupeesToPaise(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });

  it("computes line totals and rejects a non-positive quantity", () => {
    expect(lineTotalPaise(34300, 2)).toBe(68600);
    expect(() => lineTotalPaise(34300, 0)).toThrow(RangeError);
    expect(() => lineTotalPaise(34300, 1.5)).toThrow(RangeError);
  });

  it("sums amounts with no fees", () => {
    expect(sumPaise([100, 250, 50])).toBe(400);
    expect(sumPaise([])).toBe(0);
  });

  it("converts back and formats", () => {
    expect(paiseToRupees(34300)).toBe(343);
    expect(formatPaise(34300)).toBe("₹343.00");
    expect(formatPaise(305)).toBe("₹3.05");
    expect(() => paiseToRupees(3.5)).toThrow(RangeError);
  });
});
