/**
 * Restaurant opening hours.
 *
 * The dataset stores them as "HH:MM-HH:MM" in Asia/Kolkata local time. Some
 * restaurants trade across midnight ("18:00-02:00"), so a window is kept as
 * minutes-from-midnight and understood to wrap when close <= open. Whether a
 * restaurant is *actually* open is `is_open` AND the current time inside the
 * window; either one being false means it cannot take items.
 */

export interface OpenWindow {
  /** Minutes from midnight when the restaurant opens. */
  openMinutes: number;
  /** Minutes from midnight when it closes; may be <= openMinutes when it wraps. */
  closeMinutes: number;
}

const OPEN_HOURS_PATTERN = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/;

function toMinutes(hours: string, minutes: string, spec: string): number {
  const h = Number(hours);
  const m = Number(minutes);
  if (h > 23 || m > 59) {
    throw new RangeError(`parseOpenHours: invalid time in "${spec}"`);
  }
  return h * 60 + m;
}

/** Parse "HH:MM-HH:MM". Throws on anything else rather than guessing. */
export function parseOpenHours(spec: string): OpenWindow {
  const match = OPEN_HOURS_PATTERN.exec(spec.trim());
  if (!match) {
    throw new RangeError(`parseOpenHours: expected "HH:MM-HH:MM", got "${spec}"`);
  }
  const [, openH, openM, closeH, closeM] = match as unknown as [string, string, string, string, string];
  return {
    openMinutes: toMinutes(openH, openM, spec),
    closeMinutes: toMinutes(closeH, closeM, spec)
  };
}

/**
 * Is `minutesFromMidnight` inside the window? A close of 02:00 is read as the
 * next day when it is earlier than the open time. A zero-length window
 * (open === close) is treated as always closed.
 */
export function isOpenAt(spec: string, minutesFromMidnight: number): boolean {
  if (!Number.isInteger(minutesFromMidnight) || minutesFromMidnight < 0 || minutesFromMidnight >= 24 * 60) {
    throw new RangeError(`isOpenAt: minutesFromMidnight out of range: ${minutesFromMidnight}`);
  }
  const { openMinutes, closeMinutes } = parseOpenHours(spec);
  if (openMinutes === closeMinutes) return false;
  if (openMinutes < closeMinutes) {
    return minutesFromMidnight >= openMinutes && minutesFromMidnight < closeMinutes;
  }
  // Wraps midnight, e.g. 18:00-02:00.
  return minutesFromMidnight >= openMinutes || minutesFromMidnight < closeMinutes;
}

/** Hours and minutes of a wall clock, which is all the window maths needs. */
export interface WallClock {
  hours: number;
  minutes: number;
}

export function minutesOfDay(clock: WallClock): number {
  return clock.hours * 60 + clock.minutes;
}

/**
 * The wall-clock time in a named IANA zone. Called with the injected clock so
 * tests can freeze "now"; production passes the real clock.
 */
export function zonedWallClock(instant: Date, timeZone: string): WallClock {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(instant);
  const hours = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const minutes = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  return { hours, minutes };
}

/** The minimum a restaurant needs for an open/closed decision. */
export interface OpenStatusInput {
  isOpen: boolean;
  openHours: string;
}

/** The one function every rule uses: can this restaurant take an order now? */
export function isRestaurantOpenAt(
  restaurant: OpenStatusInput,
  instant: Date,
  timeZone: string
): boolean {
  if (!restaurant.isOpen) return false;
  return isOpenAt(restaurant.openHours, minutesOfDay(zonedWallClock(instant, timeZone)));
}
