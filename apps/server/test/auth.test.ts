import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { systemClock } from "../src/clock";
import { profiles } from "../src/db/schema";
import { setupTestDb, truncateAll, type TestContext } from "./helpers";

describe("auth", () => {
  let ctx: TestContext;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    ctx = await setupTestDb();
    app = createApp({ db: ctx.db, config: ctx.config, clock: systemClock });
  });

  afterAll(async () => {
    await ctx.pool.end();
  });

  it("signs up, sets an httpOnly cookie, and exposes the user via /me", async () => {
    await truncateAll(ctx.db);

    const signup = await request(app)
      .post("/api/auth/signup")
      .send({ email: "aarthi@example.com", password: "supersecret", diet: "veg", city: "Pune" });

    expect(signup.status).toBe(201);
    expect(signup.body.user.email).toBe("aarthi@example.com");

    const setCookie = signup.headers["set-cookie"];
    expect(setCookie).toBeDefined();
    const cookie = (setCookie as unknown as string[])[0] ?? "";
    expect(cookie).toContain("HttpOnly");

    const me = await request(app).get("/api/auth/me").set("Cookie", cookie);
    expect(me.status).toBe(200);
    expect(me.body.user.id).toBe(signup.body.user.id);

    const [profile] = await ctx.db.select().from(profiles).where(eq(profiles.userId, signup.body.user.id));
    expect(profile?.diet).toBe("veg");
  });

  it("rejects a duplicate email with 409", async () => {
    const res = await request(app)
      .post("/api/auth/signup")
      .send({ email: "aarthi@example.com", password: "supersecret" });
    expect(res.status).toBe(409);
  });

  it("rejects a short password with 400", async () => {
    const res = await request(app).post("/api/auth/signup").send({ email: "short@example.com", password: "123" });
    expect(res.status).toBe(400);
  });

  it("logs in with the right password and rejects the wrong one", async () => {
    const ok = await request(app)
      .post("/api/auth/login")
      .send({ email: "aarthi@example.com", password: "supersecret" });
    expect(ok.status).toBe(200);

    const bad = await request(app)
      .post("/api/auth/login")
      .send({ email: "aarthi@example.com", password: "wrong-password" });
    expect(bad.status).toBe(401);
  });

  it("logs out and invalidates the session", async () => {
    const login = await request(app)
      .post("/api/auth/login")
      .send({ email: "aarthi@example.com", password: "supersecret" });
    const cookie = (login.headers["set-cookie"] as unknown as string[])[0] ?? "";

    const logout = await request(app).post("/api/auth/logout").set("Cookie", cookie);
    expect(logout.status).toBe(204);

    const me = await request(app).get("/api/auth/me").set("Cookie", cookie);
    expect(me.status).toBe(401);
  });

  it("returns 401 for /me without a session", async () => {
    const res = await request(app).get("/api/auth/me");
    expect(res.status).toBe(401);
  });
});
