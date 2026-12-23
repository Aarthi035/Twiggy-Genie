/**
 * A clock is anything that can tell the current time. Tests inject a fixed
 * clock so "closed now", ETA and order status are deterministic.
 */
export interface Clock {
  now(): Date;
}

export const systemClock: Clock = {
  now: () => new Date()
};

/** A clock frozen at a specific instant, for tests and evals. */
export function fixedClock(isoOrDate: string | Date): Clock {
  const instant = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(instant.getTime())) throw new RangeError(`fixedClock: invalid date: ${String(isoOrDate)}`);
  return { now: () => new Date(instant.getTime()) };
}
