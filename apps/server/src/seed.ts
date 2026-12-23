import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { rupeesToPaise } from "@twiggy/core";
import { sql } from "drizzle-orm";
import { DATA_DIR, loadConfig } from "./config";
import { createDatabase, type Database } from "./db/client";
import { dishes, restaurants } from "./db/schema";

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

function readJson<T>(fileName: string): T {
  const filePath = path.join(DATA_DIR, fileName);
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    batches.push(items.slice(i, i + size));
  }
  return batches;
}

function toRestaurantRow(raw: RawRestaurant) {
  return {
    id: raw.id,
    name: raw.name,
    city: raw.city,
    cuisine: raw.cuisine,
    description: raw.description,
    lat: raw.lat,
    lng: raw.lng,
    rating: raw.rating,
    openHours: raw.open_hours,
    isOpen: raw.is_open,
    priceBand: raw.price_band
  };
}

function toDishRow(raw: RawDish) {
  return {
    id: raw.id,
    restaurantId: raw.restaurant_id,
    name: raw.name,
    vegType: raw.veg_type,
    jainFriendly: raw.jain_friendly,
    spiceLevel: raw.spice_level,
    allergens: raw.allergens,
    pricePaise: rupeesToPaise(raw.price),
    prepMinutes: raw.prep_minutes,
    rating: raw.rating
  };
}

/**
 * Idempotent seed: re-running updates existing rows instead of duplicating.
 * Uses `excluded.*` so an update always matches the incoming dataset row.
 */
export async function seedDatabase(db: Database): Promise<{ restaurants: number; dishes: number }> {
  const rawRestaurants = readJson<RawRestaurant[]>("restaurants.json");
  const rawDishes = readJson<RawDish[]>("dishes.json");

  await db.transaction(async (tx) => {
    for (const batch of chunk(rawRestaurants, 200)) {
      await tx
        .insert(restaurants)
        .values(batch.map(toRestaurantRow))
        .onConflictDoUpdate({
          target: restaurants.id,
          set: {
            name: sql`excluded.name`,
            city: sql`excluded.city`,
            cuisine: sql`excluded.cuisine`,
            description: sql`excluded.description`,
            lat: sql`excluded.lat`,
            lng: sql`excluded.lng`,
            rating: sql`excluded.rating`,
            openHours: sql`excluded.open_hours`,
            isOpen: sql`excluded.is_open`,
            priceBand: sql`excluded.price_band`
          }
        });
    }

    for (const batch of chunk(rawDishes, 500)) {
      await tx
        .insert(dishes)
        .values(batch.map(toDishRow))
        .onConflictDoUpdate({
          target: dishes.id,
          set: {
            restaurantId: sql`excluded.restaurant_id`,
            name: sql`excluded.name`,
            vegType: sql`excluded.veg_type`,
            jainFriendly: sql`excluded.jain_friendly`,
            spiceLevel: sql`excluded.spice_level`,
            allergens: sql`excluded.allergens`,
            pricePaise: sql`excluded.price_paise`,
            prepMinutes: sql`excluded.prep_minutes`,
            rating: sql`excluded.rating`
          }
        });
    }
  });

  return { restaurants: rawRestaurants.length, dishes: rawDishes.length };
}

async function main(): Promise<void> {
  const config = loadConfig();
  const { db, pool } = createDatabase(config.databaseUrl);
  try {
    const counts = await seedDatabase(db);
    console.log(`Seeded ${counts.restaurants} restaurants and ${counts.dishes} dishes.`);
  } finally {
    await pool.end();
  }
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (invokedDirectly) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
