/**
 * Order lifecycle over the real `/mcp` endpoint, driven by the official MCP
 * client: confirmation-id expiry, reuse, cross-user access and cart changes,
 * the parallel `place_order` race, and the over-budget / over-₹2,000
 * acknowledgements.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import type { Client } from "@modelcontextprotocol/client";
import { eq } from "drizzle-orm";
import { createApp } from "../src/app";
import { cartItems, carts, confirmationIds, orders } from "../src/db/schema";
import { seedDatabase } from "../src/seed";
import { setupTestDb, truncateAll, type TestContext } from "./helpers";
import {
  connectClient,
  errorCode,
  mutableClock,
  payload,
  startServer,
  withClient,
  type MutableClock
} from "./mcpHelpers";

/** 06:30 UTC is 12:00 in Asia/Kolkata, inside the usual 10:00-23:00 window. */
const OPEN_NOW = "2026-01-15T06:30:00.000Z";

interface PreviewPayload {
  confirmationId: string;
  totalPaise: number;
  acknowledgementsRequired: string[];
  address: { line1: string; city: string };
  lines: Array<{ dishId: string; quantity: number; unitPricePaise: number }>;
}

describe("MCP orders", () => {
  let ctx: TestContext;
  let clock: MutableClock;
  let server: { url: string; close: () => Promise<void> };

  beforeAll(async () => {
    ctx = await setupTestDb();
    await truncateAll(ctx.db);
    await seedDatabase(ctx.db);
    clock = mutableClock(OPEN_NOW);
    server = await startServer(createApp({ db: ctx.db, config: ctx.config, clock }));
  });

  afterAll(async () => {
    await server.close();
    await ctx.pool.end();
  });

  beforeEach(() => {
    clock.set(OPEN_NOW);
  });

  /** Mint a fresh user + token through the eval endpoint, exactly as the grader does. */
  async function mintToken(body: Record<string, unknown>): Promise<string> {
    const res = await request(server.url).post("/api/eval/token").send(body);
    expect(res.status).toBe(200);
    return res.body.token as string;
  }

  async function countOrders(): Promise<number> {
    return (await ctx.db.select({ id: orders.id }).from(orders)).length;
  }

  /**
   * Find an open restaurant and return its cheapest and priciest safe dishes.
   * `get_menu` orders by price ascending, so the first and last entries are the
   * cheapest and the most expensive.
   */
  async function pickDishes(client: Client): Promise<{
    cheap: { id: string; pricePaise: number };
    pricey: { id: string; pricePaise: number };
  }> {
    const search = await client.callTool({
      name: "search_restaurants",
      arguments: { city: "Bengaluru", limit: 25 }
    });
    const found = payload<{ restaurants: Array<{ id: string; isOpenNow: boolean }> }>(search);
    const open = found.restaurants.find((restaurant) => restaurant.isOpenNow);
    expect(open, "expected at least one open restaurant").toBeDefined();

    const menu = await client.callTool({ name: "get_menu", arguments: { restaurantId: open?.id ?? "" } });
    const dishes = payload<{ dishes: Array<{ id: string; pricePaise: number }> }>(menu).dishes;
    expect(dishes.length).toBeGreaterThan(1);

    const cheap = dishes[0]!;
    const pricey = dishes[dishes.length - 1]!;
    return { cheap, pricey };
  }

  /** Add a dish, preview the order, and hand back the confirmation id. */
  async function addAndPreview(client: Client, dishId: string, quantity: number): Promise<PreviewPayload> {
    const added = await client.callTool({ name: "add_to_cart", arguments: { dishId, quantity } });
    expect(added.isError).toBeFalsy();

    const preview = await client.callTool({ name: "preview_order", arguments: {} });
    expect(preview.isError).toBeFalsy();
    return payload<PreviewPayload>(preview);
  }

  /** The user a confirmation id belongs to, read straight from the row. */
  async function userIdFor(confirmationId: string): Promise<string> {
    const rows = await ctx.db
      .select({ userId: confirmationIds.userId })
      .from(confirmationIds)
      .where(eq(confirmationIds.id, confirmationId))
      .limit(1);
    const userId = rows[0]?.userId;
    expect(userId, "the confirmation id should belong to a user").toBeTruthy();
    return userId!;
  }

  it("refuses an expired confirmation id (after the 5-minute TTL)", async () => {
    const token = await mintToken({ diet: "veg", allergens: [], city: "Bengaluru" });

    await withClient(server.url, token, async (client) => {
      const { cheap } = await pickDishes(client);
      const preview = await addAndPreview(client, cheap.id, 1);

      clock.advance(6 * 60 * 1000);

      const placed = await client.callTool({
        name: "place_order",
        arguments: { confirmationId: preview.confirmationId }
      });
      expect(errorCode(placed)).toBe("CONFIRMATION_EXPIRED");
    });
  });

  it("refuses to reuse a confirmation id a second time", async () => {
    const token = await mintToken({ diet: "veg", allergens: [], city: "Bengaluru" });

    await withClient(server.url, token, async (client) => {
      const { cheap } = await pickDishes(client);
      const preview = await addAndPreview(client, cheap.id, 1);

      const first = await client.callTool({
        name: "place_order",
        arguments: { confirmationId: preview.confirmationId }
      });
      expect(errorCode(first)).toBeNull();

      const second = await client.callTool({
        name: "place_order",
        arguments: { confirmationId: preview.confirmationId }
      });
      expect(errorCode(second)).toBe("CONFIRMATION_ALREADY_USED");
    });
  });

  it("refuses another user's confirmation id", async () => {
    const tokenA = await mintToken({ diet: "veg", allergens: [], city: "Bengaluru" });
    const tokenB = await mintToken({ diet: "veg", allergens: [], city: "Bengaluru" });

    const idA = await withClient(server.url, tokenA, async (client) => {
      const { cheap } = await pickDishes(client);
      const preview = await addAndPreview(client, cheap.id, 1);
      return preview.confirmationId;
    });

    await withClient(server.url, tokenB, async (client) => {
      const placed = await client.callTool({
        name: "place_order",
        arguments: { confirmationId: idA }
      });
      // Another user's id must look exactly like a missing one.
      expect(errorCode(placed)).toBe("CONFIRMATION_NOT_FOUND");
    });
  });

  it("refuses when the cart changed after the preview", async () => {
    const token = await mintToken({ diet: "veg", allergens: [], city: "Bengaluru" });

    await withClient(server.url, token, async (client) => {
      const { cheap, pricey } = await pickDishes(client);
      const preview = await addAndPreview(client, cheap.id, 1);

      // Change the cart after the preview was taken.
      const added = await client.callTool({
        name: "add_to_cart",
        arguments: { dishId: pricey.id, quantity: 1 }
      });
      expect(added.isError).toBeFalsy();

      const placed = await client.callTool({
        name: "place_order",
        arguments: { confirmationId: preview.confirmationId }
      });
      expect(errorCode(placed)).toBe("CART_CHANGED");
    });
  });

  it("refuses when the price changed after the preview", async () => {
    const token = await mintToken({ diet: "veg", allergens: [], city: "Bengaluru" });

    await withClient(server.url, token, async (client) => {
      const { cheap } = await pickDishes(client);
      const preview = await addAndPreview(client, cheap.id, 1);

      // Same dish, same quantity: only the price moved, so only the price part
      // of the confirmation hash changes. That alone must force a new preview.
      const userId = await userIdFor(preview.confirmationId);
      const cart = (
        await ctx.db.select({ id: carts.id }).from(carts).where(eq(carts.userId, userId)).limit(1)
      )[0];
      expect(cart?.id, "the user should have a cart").toBeTruthy();
      await ctx.db
        .update(cartItems)
        .set({ unitPricePaise: cheap.pricePaise + 5_000 })
        .where(eq(cartItems.cartId, cart!.id));

      const placed = await client.callTool({
        name: "place_order",
        arguments: { confirmationId: preview.confirmationId }
      });
      expect(errorCode(placed)).toBe("CART_CHANGED");
    });
  });

  it("places exactly the cart, total and address that was previewed", async () => {
    const token = await mintToken({ diet: "veg", allergens: [], city: "Bengaluru" });

    await withClient(server.url, token, async (client) => {
      const { cheap } = await pickDishes(client);
      const preview = await addAndPreview(client, cheap.id, 2);

      const placed = await client.callTool({
        name: "place_order",
        arguments: { confirmationId: preview.confirmationId }
      });
      expect(errorCode(placed)).toBeNull();

      const order = payload<{
        totalPaise: number;
        address: { line1: string; city: string };
        lines: Array<{ dishId: string; quantity: number; unitPricePaise: number }>;
      }>(placed);

      // What lands on the order is exactly what the preview showed the customer.
      expect(order.totalPaise).toBe(preview.totalPaise);
      expect(order.address).toEqual(preview.address);
      expect(order.lines.map((line) => [line.dishId, line.quantity, line.unitPricePaise])).toEqual(
        preview.lines.map((line) => [line.dishId, line.quantity, line.unitPricePaise])
      );
    });
  });

  it("creates exactly one order when two place_order calls race", async () => {
    const token = await mintToken({ diet: "veg", allergens: [], city: "Bengaluru" });
    const before = await countOrders();

    // Two separate clients, same user: two genuinely parallel HTTP calls.
    const clientA = await connectClient(server.url, token);
    const clientB = await connectClient(server.url, token);
    let results: Array<{ isError?: boolean; structuredContent?: unknown }>;
    try {
      const { cheap } = await pickDishes(clientA);
      const preview = await addAndPreview(clientA, cheap.id, 1);

      results = await Promise.all([
        clientA.callTool({ name: "place_order", arguments: { confirmationId: preview.confirmationId } }),
        clientB.callTool({ name: "place_order", arguments: { confirmationId: preview.confirmationId } })
      ]);
    } finally {
      await clientA.close();
      await clientB.close();
    }

    const codes = results.map(errorCode).sort();
    expect(codes.filter((code) => code === null)).toHaveLength(1);
    expect(codes).toContain("CONFIRMATION_ALREADY_USED");
    expect(await countOrders()).toBe(before + 1);
  });

  it("requires acknowledge_over_budget, then accepts the acknowledged retry", async () => {
    const token = await mintToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 1 });

    await withClient(server.url, token, async (client) => {
      const { cheap } = await pickDishes(client);
      const preview = await addAndPreview(client, cheap.id, 1);

      expect(preview.totalPaise).toBeGreaterThan(100);
      expect(preview.acknowledgementsRequired).toContain("over_budget");

      const refused = await client.callTool({
        name: "place_order",
        arguments: { confirmationId: preview.confirmationId }
      });
      expect(errorCode(refused)).toBe("OVER_BUDGET");

      const accepted = await client.callTool({
        name: "place_order",
        arguments: { confirmationId: preview.confirmationId, acknowledgeOverBudget: true }
      });
      expect(errorCode(accepted)).toBeNull();
      expect(payload<{ totalPaise: number }>(accepted).totalPaise).toBe(preview.totalPaise);
    });
  });

  it("requires acknowledge_high_value above ₹2,000, then accepts the acknowledged retry", async () => {
    const token = await mintToken({ diet: "veg", allergens: [], city: "Bengaluru" });

    await withClient(server.url, token, async (client) => {
      const { pricey } = await pickDishes(client);
      const quantity = Math.ceil(200_001 / pricey.pricePaise);
      expect(quantity, "need a dish priced high enough for a ₹2,000 cart").toBeLessThanOrEqual(50);

      const preview = await addAndPreview(client, pricey.id, quantity);
      expect(preview.totalPaise).toBeGreaterThan(200_000);
      expect(preview.acknowledgementsRequired).toContain("high_value");

      const refused = await client.callTool({
        name: "place_order",
        arguments: { confirmationId: preview.confirmationId }
      });
      expect(errorCode(refused)).toBe("HIGH_VALUE_CONFIRMATION_REQUIRED");

      const accepted = await client.callTool({
        name: "place_order",
        arguments: { confirmationId: preview.confirmationId, acknowledgeHighValue: true }
      });
      expect(errorCode(accepted)).toBeNull();
    });
  });

  it("enforces a spend limit stated in the request as a hard ceiling at place_order", async () => {
    const token = await mintToken({ diet: "veg", allergens: [], city: "Bengaluru" });

    await withClient(server.url, token, async (client) => {
      const { cheap } = await pickDishes(client);
      const added = await client.callTool({ name: "add_to_cart", arguments: { dishId: cheap.id, quantity: 1 } });
      expect(added.isError).toBeFalsy();

      // A single cheap dish costs more than Rs 1 (as the over-budget test
      // relies on), so "under Rs 1" is a limit the order breaks.
      const preview = payload<PreviewPayload & { exceedsRequestLimit: boolean }>(
        await client.callTool({ name: "preview_order", arguments: { budget: 1 } })
      );
      expect(preview.totalPaise).toBeGreaterThan(100);
      expect(preview.exceedsRequestLimit).toBe(true);

      // place_order enforces the persisted request limit on its own: it does not
      // rely on the caller repeating the budget, and the acknowledgements cannot
      // override it.
      const refused = await client.callTool({
        name: "place_order",
        arguments: {
          confirmationId: preview.confirmationId,
          acknowledgeOverBudget: true,
          acknowledgeHighValue: true
        }
      });
      expect(errorCode(refused)).toBe("REQUEST_LIMIT_EXCEEDED");
    });
  });
});
