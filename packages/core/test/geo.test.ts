import { describe, expect, it } from "vitest";
import { cartEtaMinutes, etaMinutes, haversineKm, travelMinutes } from "../src/geo";

describe("haversineKm", () => {
  it("is zero for the same point", () => {
    expect(haversineKm({ lat: 12.9716, lng: 77.5946 }, { lat: 12.9716, lng: 77.5946 })).toBe(0);
  });

  it("measures one degree of latitude as about 111 km", () => {
    expect(haversineKm({ lat: 0, lng: 0 }, { lat: 1, lng: 0 })).toBeCloseTo(111.19, 1);
  });

  it("is symmetric", () => {
    const a = { lat: 12.9716, lng: 77.5946 };
    const b = { lat: 13.04221, lng: 77.61355 };
    expect(haversineKm(a, b)).toBeCloseTo(haversineKm(b, a), 10);
  });
});

describe("travelMinutes", () => {
  it("rounds partial minutes up so we never over-promise", () => {
    expect(travelMinutes(8, 24)).toBe(20);
    expect(travelMinutes(0.1, 24)).toBe(1);
    expect(travelMinutes(0, 24)).toBe(0);
  });

  it("rejects a non-positive speed", () => {
    expect(() => travelMinutes(5, 0)).toThrow(RangeError);
    expect(() => travelMinutes(5, -1)).toThrow(RangeError);
  });
});

describe("etaMinutes", () => {
  it("is prep time plus travel time", () => {
    expect(etaMinutes(10, 8, 24)).toBe(30);
  });
});

describe("cartEtaMinutes", () => {
  it("uses the longest prep time in the cart, not the sum", () => {
    // Prep times 10 and 18 -> 18 is the longest; travel is 20 minutes.
    expect(cartEtaMinutes([10, 18], 8, 24)).toBe(38);
    expect(cartEtaMinutes([10, 18], 8, 24)).toBe(18 + travelMinutes(8, 24));
  });

  it("is just travel time for an empty cart", () => {
    expect(cartEtaMinutes([], 8, 24)).toBe(20);
  });
});
