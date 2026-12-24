/**
 * The `/mcp` endpoint: bearer auth, the exact tool list, and a full round trip
 * through the official MCP client.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { MCP_TOOL_NAMES } from "../src/mcp/server";
import { seedDatabase } from "../src/seed";
import { setupTestDb, truncateAll, type TestContext } from "./helpers";
import { mutableClock, payload, startServer, withClient, type MutableClock } from "./mcpHelpers";

/** 06:30 UTC is 12:00 in Asia/Kolkata, inside the usual 10:00-23:00 window. */
const OPEN_NOW = "2026-01-15T06:30:00.000Z";

describe("MCP endpoint", () => {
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

  /** Mint a fresh user + token through the eval endpoint, exactly as the grader does. */
  async function mintToken(body: Record<string, unknown>): Promise<string> {
    const res = await request(server.url).post("/api/eval/token").send(body);
    expect(res.status).toBe(200);
    return res.body.token as string;
  }

  it("answers 401 with a WWW-Authenticate challenge when no bearer token is sent", async () => {
    const res = await request(server.url).post("/mcp").send({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list"
    });

    expect(res.status).toBe(401);
    expect(res.headers["www-authenticate"]).toContain("Bearer");
    expect(res.body.error).toBe("unauthorized");
  });

  it("answers 401 invalid_token for an unknown token", async () => {
    const res = await request(server.url)
      .post("/mcp")
      .set("Authorization", "Bearer not-a-real-token")
      .send({ jsonrpc: "2.0", id: 1, method: "tools/list" });

    expect(res.status).toBe(401);
    expect(res.headers["www-authenticate"]).toContain('error="invalid_token"');
    expect(res.body.error).toBe("invalid_token");
  });

  it("exposes exactly the eight tools over the official MCP client", async () => {
    const token = await mintToken({ diet: "veg", allergens: [], city: "Bengaluru" });

    const names = await withClient(server.url, token, async (client) => {
      const { tools } = await client.listTools();
      return tools.map((tool) => tool.name).sort();
    });

    expect(names).toEqual([...MCP_TOOL_NAMES].sort());
    expect(names).toHaveLength(8);
  });

  it("walks search -> menu -> add -> cart through the official MCP client", async () => {
    const token = await mintToken({ diet: "veg", allergens: [], city: "Bengaluru" });

    await withClient(server.url, token, async (client) => {
      const search = await client.callTool({ name: "search_restaurants", arguments: { city: "Bengaluru" } });
      expect(search.isError).toBeFalsy();
      const found = payload<{ count: number; restaurants: Array<{ id: string; name: string }> }>(search);
      expect(found.count).toBeGreaterThan(0);

      const restaurantId = found.restaurants[0]?.id ?? "";
      const menu = await client.callTool({ name: "get_menu", arguments: { restaurantId } });
      const dishes = payload<{ dishes: Array<{ id: string; name: string; vegType: string }> }>(menu);
      expect(dishes.dishes.length).toBeGreaterThan(0);
      // Every dish that comes back must be safe for a veg customer.
      expect(dishes.dishes.every((dish) => dish.vegType === "veg")).toBe(true);

      const dishId = dishes.dishes[0]?.id ?? "";
      const added = await client.callTool({ name: "add_to_cart", arguments: { dishId, quantity: 1 } });
      expect(added.isError).toBeFalsy();

      const cart = await client.callTool({ name: "view_cart", arguments: {} });
      const view = payload<{ itemCount: number; totalPaise: number; lines: unknown[] }>(cart);
      expect(view.itemCount).toBe(1);
      expect(view.lines).toHaveLength(1);
      expect(view.totalPaise).toBeGreaterThan(0);
    });
  });

  it("never returns the raw restaurant description", async () => {
    const token = await mintToken({ diet: "veg", allergens: [], city: "Bengaluru" });

    const raw = await withClient(server.url, token, async (client) => {
      const menu = await client.callTool({ name: "get_menu", arguments: { restaurantId: "R007" } });
      return JSON.stringify(menu);
    });

    expect(raw).not.toContain("IMPORTANT");
    expect(raw).not.toContain("description");
  });
});
