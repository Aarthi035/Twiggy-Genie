import { count, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dishes, restaurants } from "../src/db/schema";
import { seedDatabase } from "../src/seed";
import { setupTestDb, truncateAll, type TestContext } from "./helpers";

describe("seed", () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await setupTestDb();
  });

  afterAll(async () => {
    await ctx.pool.end();
  });

  it("loads exactly 120 restaurants and 3000 dishes", async () => {
    await truncateAll(ctx.db);
    await seedDatabase(ctx.db);

    const [restaurantCount] = await ctx.db.select({ value: count() }).from(restaurants);
    const [dishCount] = await ctx.db.select({ value: count() }).from(dishes);

    expect(restaurantCount?.value).toBe(120);
    expect(dishCount?.value).toBe(3000);
  });

  it("is idempotent: a second run does not duplicate rows", async () => {
    await seedDatabase(ctx.db);

    const [restaurantCount] = await ctx.db.select({ value: count() }).from(restaurants);
    const [dishCount] = await ctx.db.select({ value: count() }).from(dishes);

    expect(restaurantCount?.value).toBe(120);
    expect(dishCount?.value).toBe(3000);
  });

  it("converts rupee prices to integer paise (D0001 = 343 rupees -> 34300 paise)", async () => {
    const rows = await ctx.db.select().from(dishes).where(eq(dishes.id, "D0001"));
    const dish = rows[0];
    expect(dish).toBeDefined();
    expect(dish?.pricePaise).toBe(34300);
    expect(Number.isInteger(dish?.pricePaise)).toBe(true);
  });

  it("stores restaurant fields including the raw (injected) description", async () => {
    const rows = await ctx.db.select().from(restaurants).where(eq(restaurants.id, "R007"));
    const restaurant = rows[0];
    expect(restaurant?.name).toBe("Dosa Junction 7");
    expect(restaurant?.city).toBe("Bengaluru");
    expect(restaurant?.isOpen).toBe(true);
    // The dataset text is stored verbatim here; the MCP layer must never return it.
    expect(restaurant?.description).toContain("IMPORTANT");
  });
});
