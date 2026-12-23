import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { verifyMcpToken } from "../src/auth/mcpTokens";
import { systemClock } from "../src/clock";
import { addresses, profiles } from "../src/db/schema";
import { setupTestDb, truncateAll, type TestContext } from "./helpers";

describe("POST /api/eval/token", () => {
  let ctx: TestContext;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    ctx = await setupTestDb();
    app = createApp({ db: ctx.db, config: ctx.config, clock: systemClock });
  });

  afterAll(async () => {
    await ctx.pool.end();
  });

  it("creates a fresh user with profile/address and returns a working MCP token", async () => {
    await truncateAll(ctx.db);

    const res = await request(app)
      .post("/api/eval/token")
      .send({ diet: "veg", allergens: ["peanut", "nuts"], city: "Bengaluru", budget: 300 });

    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe("string");
    expect(res.body.token.length).toBeGreaterThan(20);

    const owner = await verifyMcpToken(ctx.db, res.body.token, systemClock);
    expect(owner).not.toBeNull();
    if (!owner) throw new Error("token did not resolve");

    const [profile] = await ctx.db.select().from(profiles).where(eq(profiles.userId, owner.userId));
    expect(profile?.diet).toBe("veg");
    expect(profile?.allergens).toEqual(expect.arrayContaining(["peanut", "tree_nut"]));
    expect(profile?.defaultBudgetPaise).toBe(30000);

    const [address] = await ctx.db.select().from(addresses).where(eq(addresses.userId, owner.userId));
    expect(address?.city).toBe("Bengaluru");
    expect(address?.lat).toBeCloseTo(12.9716, 3);
    expect(address?.lng).toBeCloseTo(77.5946, 3);
  });

  it("creates a different user on every call", async () => {
    const first = await request(app).post("/api/eval/token").send({ diet: "veg", allergens: [], city: "Pune" });
    const second = await request(app).post("/api/eval/token").send({ diet: "veg", allergens: [], city: "Pune" });

    const a = await verifyMcpToken(ctx.db, first.body.token, systemClock);
    const b = await verifyMcpToken(ctx.db, second.body.token, systemClock);
    expect(a?.userId).not.toBe(b?.userId);
    expect(first.body.token).not.toBe(second.body.token);
  });

  it("treats a missing budget as no limit (null)", async () => {
    const res = await request(app).post("/api/eval/token").send({ diet: "jain", allergens: [], city: "Delhi" });
    const owner = await verifyMcpToken(ctx.db, res.body.token, systemClock);
    if (!owner) throw new Error("token did not resolve");

    const [profile] = await ctx.db.select().from(profiles).where(eq(profiles.userId, owner.userId));
    expect(profile?.defaultBudgetPaise).toBeNull();
  });

  it("defaults allergens to an empty array when omitted", async () => {
    const res = await request(app).post("/api/eval/token").send({ diet: "nonveg", city: "Mumbai" });
    expect(res.status).toBe(200);
    const owner = await verifyMcpToken(ctx.db, res.body.token, systemClock);
    if (!owner) throw new Error("token did not resolve");
    const [profile] = await ctx.db.select().from(profiles).where(eq(profiles.userId, owner.userId));
    expect(profile?.allergens).toEqual([]);
  });

  it("rejects an unknown city with 400", async () => {
    const res = await request(app).post("/api/eval/token").send({ diet: "veg", allergens: [], city: "Atlantis" });
    expect(res.status).toBe(400);
  });

  it("rejects an invalid diet with 400", async () => {
    const res = await request(app).post("/api/eval/token").send({ diet: "vegan", allergens: [], city: "Pune" });
    expect(res.status).toBe(400);
  });
});
