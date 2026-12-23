import { describe, expect, it } from "vitest";
import {
  isOpenAt,
  isRestaurantOpenAt,
  minutesOfDay,
  parseOpenHours,
  zonedWallClock
} from "../src/hours";

describe("parseOpenHours", () => {
  it("parses a normal daytime window", () => {
    expect(parseOpenHours("10:00-23:00")).toEqual({ openMinutes: 600, closeMinutes: 1380 });
  });

  it("parses a window that wraps past midnight", () => {
    expect(parseOpenHours("18:00-02:00")).toEqual({ openMinutes: 1080, closeMinutes: 120 });
  });

  it("throws on malformed input instead of guessing", () => {
    expect(() => parseOpenHours("10am-11pm")).toThrow(RangeError);
    expect(() => parseOpenHours("25:00-26:00")).toThrow(RangeError);
  });
});

describe("isOpenAt", () => {
  it("is open from the opening minute and closed at the closing minute", () => {
    expect(isOpenAt("10:00-23:00", 599)).toBe(false);
    expect(isOpenAt("10:00-23:00", 600)).toBe(true);
    expect(isOpenAt("10:00-23:00", 1379)).toBe(true);
    expect(isOpenAt("10:00-23:00", 1380)).toBe(false);
  });

  it("handles 18:00-02:00 across midnight", () => {
    // Before opening.
    expect(isOpenAt("18:00-02:00", 1079)).toBe(false); // 17:59
    // Opens at 18:00.
    expect(isOpenAt("18:00-02:00", 1080)).toBe(true); // 18:00
    // Late evening still open.
    expect(isOpenAt("18:00-02:00", 1380)).toBe(true); // 23:00
    // 23:59 still open.
    expect(isOpenAt("18:00-02:00", 1439)).toBe(true);
    // Past midnight still open.
    expect(isOpenAt("18:00-02:00", 0)).toBe(true); // 00:00
    expect(isOpenAt("18:00-02:00", 119)).toBe(true); // 01:59
    // Closes at 02:00.
    expect(isOpenAt("18:00-02:00", 120)).toBe(false); // 02:00
    expect(isOpenAt("18:00-02:00", 600)).toBe(false); // 10:00
  });

  it("treats a zero-length window as always closed", () => {
    expect(isOpenAt("12:00-12:00", 720)).toBe(false);
  });

  it("rejects out-of-range minutes", () => {
    expect(() => isOpenAt("10:00-23:00", 1440)).toThrow(RangeError);
    expect(() => isOpenAt("10:00-23:00", -1)).toThrow(RangeError);
  });
});

describe("zonedWallClock and isRestaurantOpenAt", () => {
  // 13:00 UTC is 18:30 in Asia/Kolkata (UTC+5:30).
  const at1830Ist = new Date("2026-12-24T13:00:00Z");

  it("reads the wall clock in a timezone", () => {
    expect(zonedWallClock(at1830Ist, "Asia/Kolkata")).toEqual({ hours: 18, minutes: 30 });
    expect(minutesOfDay({ hours: 18, minutes: 30 })).toBe(1110);
  });

  it("treats is_open false as closed even during opening hours", () => {
    expect(isRestaurantOpenAt({ isOpen: false, openHours: "10:00-23:00" }, at1830Ist, "Asia/Kolkata")).toBe(
      false
    );
  });

  it("opens a 18:00-02:00 restaurant at 18:30 IST and closes a 10:00-23:00 one is still open", () => {
    expect(isRestaurantOpenAt({ isOpen: true, openHours: "18:00-02:00" }, at1830Ist, "Asia/Kolkata")).toBe(true);
    expect(isRestaurantOpenAt({ isOpen: true, openHours: "10:00-23:00" }, at1830Ist, "Asia/Kolkata")).toBe(true);
    // 03:00 IST = 21:30 UTC previous day.
    const at0300Ist = new Date("2026-12-23T21:30:00Z");
    expect(isRestaurantOpenAt({ isOpen: true, openHours: "18:00-02:00" }, at0300Ist, "Asia/Kolkata")).toBe(false);
    expect(isRestaurantOpenAt({ isOpen: true, openHours: "10:00-23:00" }, at0300Ist, "Asia/Kolkata")).toBe(false);
  });
});
