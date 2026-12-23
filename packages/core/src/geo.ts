/**
 * Distance and ETA.
 *
 * ETA = the longest prep time in the cart + travel time. Travel time comes from
 * the straight-line (haversine) distance between the restaurant and the
 * customer, divided by a configurable average speed. We round travel time *up*
 * to whole minutes so we never promise a delivery sooner than it can be.
 */

export interface LatLng {
  lat: number;
  lng: number;
}

const EARTH_RADIUS_KM = 6371;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/** Great-circle distance in kilometres between two points. */
export function haversineKm(from: LatLng, to: LatLng): number {
  const dLat = toRadians(to.lat - from.lat);
  const dLng = toRadians(to.lng - from.lng);
  const lat1 = toRadians(from.lat);
  const lat2 = toRadians(to.lat);
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Whole minutes to cover `distanceKm` at `speedKmph`, rounded up. */
export function travelMinutes(distanceKm: number, speedKmph: number): number {
  if (!Number.isFinite(distanceKm) || distanceKm < 0) {
    throw new RangeError(`travelMinutes: distance must be >= 0: ${distanceKm}`);
  }
  if (!Number.isFinite(speedKmph) || speedKmph <= 0) {
    throw new RangeError(`travelMinutes: speed must be > 0: ${speedKmph}`);
  }
  return Math.ceil((distanceKm / speedKmph) * 60);
}

/** ETA for a single dish: its prep time plus travel time. */
export function etaMinutes(prepMinutes: number, distanceKm: number, speedKmph: number): number {
  return prepMinutes + travelMinutes(distanceKm, speedKmph);
}

/**
 * ETA for a whole cart: the kitchen finishes all items in parallel, so the
 * slowest item decides the prep time.
 */
export function cartEtaMinutes(
  prepMinutesList: readonly number[],
  distanceKm: number,
  speedKmph: number
): number {
  const longestPrep = prepMinutesList.length === 0 ? 0 : Math.max(...prepMinutesList);
  return longestPrep + travelMinutes(distanceKm, speedKmph);
}
