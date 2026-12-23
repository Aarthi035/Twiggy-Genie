/**
 * The six cities that exist in the dataset, with approximate city-centre
 * coordinates. The eval-token endpoint uses these as the user's address so a
 * test user behaves like a real customer in that city.
 */
export const CITY_CENTRES = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 }
} as const;

export type City = keyof typeof CITY_CENTRES;

export const CITIES = Object.keys(CITY_CENTRES) as City[];

export function isCity(value: string): value is City {
  return Object.prototype.hasOwnProperty.call(CITY_CENTRES, value);
}
