import { CITY_CENTRES, DIETS, isCity } from "@twiggy/core";
import { eq } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { issueMcpToken, revokeMcpToken } from "../auth/mcpTokens";
import { verifyPassword } from "../auth/passwords";
import { createSession, destroySession, resolveSession } from "../auth/sessions";
import type { AppDeps } from "../deps";
import { clearSessionCookie, readSessionCookie, setSessionCookie } from "../http/cookies";
import { mcpTokens } from "../db/schema";
import { createUser, findUserByEmail } from "../users";

const signupSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(8).max(200),
  diet: z.enum(DIETS).default("nonveg"),
  allergens: z.array(z.string().min(1).max(40)).max(50).default([]),
  city: z.string().trim().min(1).optional(),
  budget: z.number().positive().max(1_000_000).optional()
});

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1).max(200)
});

function badRequest(res: import("express").Response, details: unknown): void {
  res.status(400).json({ error: "invalid_input", details });
}

export function createAuthRouter(deps: AppDeps): Router {
  const { db, config, clock } = deps;
  const cookieConfig = { name: config.sessionCookieName, isProduction: config.isProduction };
  const router = Router();

  router.post("/signup", async (req, res) => {
    const parsed = signupSchema.safeParse(req.body);
    if (!parsed.success) {
      badRequest(res, parsed.error.flatten());
      return;
    }
    const input = parsed.data;

    if (input.city !== undefined && !isCity(input.city)) {
      badRequest(res, { city: [`Unknown city: ${input.city}`] });
      return;
    }
    const city = input.city !== undefined && isCity(input.city) ? input.city : "Bengaluru";
    const centre = CITY_CENTRES[city];

    const existing = await findUserByEmail(db, input.email);
    if (existing) {
      res.status(409).json({ error: "email_taken" });
      return;
    }

    const user = await createUser(db, {
      email: input.email,
      password: input.password,
      diet: input.diet,
      allergens: input.allergens,
      city,
      line1: `${city} city centre`,
      lat: centre.lat,
      lng: centre.lng,
      defaultBudgetPaise: input.budget === undefined ? null : Math.round(input.budget * 100)
    });

    const session = await createSession(db, { userId: user.id, ttlHours: config.sessionTtlHours, clock });
    setSessionCookie(res, cookieConfig, session.token, session.expiresAt);
    res.status(201).json({ user });
  });

  router.post("/login", async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      badRequest(res, parsed.error.flatten());
      return;
    }

    const user = await findUserByEmail(db, parsed.data.email);
    const ok = user ? await verifyPassword(user.passwordHash, parsed.data.password) : false;
    if (!user || !ok) {
      res.status(401).json({ error: "invalid_credentials" });
      return;
    }

    const session = await createSession(db, { userId: user.id, ttlHours: config.sessionTtlHours, clock });
    setSessionCookie(res, cookieConfig, session.token, session.expiresAt);
    res.status(200).json({ user: { id: user.id, email: user.email } });
  });

  router.post("/logout", async (req, res) => {
    const token = readSessionCookie(req, cookieConfig);
    await destroySession(db, token);
    clearSessionCookie(res, cookieConfig);
    res.status(204).end();
  });

  router.get("/me", async (req, res) => {
    const token = readSessionCookie(req, cookieConfig);
    const session = await resolveSession(db, token, clock);
    if (!session) {
      res.status(401).json({ error: "not_authenticated" });
      return;
    }
    res.status(200).json({ user: { id: session.userId } });
  });

  /* ---------------------------------------------------------------- */
  /* MCP bearer tokens (issued to the logged-in user)                 */
  /* ---------------------------------------------------------------- */

  const issueTokenSchema = z.object({
    label: z.string().trim().min(1).max(80).optional()
  });

  /**
   * Issue a new MCP bearer token for the logged-in user. The web app calls
   * this so Genie can connect to /mcp as an MCP client on the user's behalf.
   * The token is returned exactly once (the server only stores its hash).
   */
  router.post("/mcp-tokens", async (req, res) => {
    const token = readSessionCookie(req, cookieConfig);
    const session = await resolveSession(db, token, clock);
    if (!session) {
      res.status(401).json({ error: "not_authenticated" });
      return;
    }

    const parsed = issueTokenSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      badRequest(res, parsed.error.flatten());
      return;
    }

    const issued = await issueMcpToken(db, {
      userId: session.userId,
      ttlHours: config.mcpTokenTtlHours,
      label: parsed.data.label ?? "genie-web",
      clock
    });

    res.status(201).json({
      id: issued.id,
      token: issued.token,
      label: parsed.data.label ?? "genie-web",
      expiresAt: issued.expiresAt.toISOString()
    });
  });

  /** List the logged-in user's MCP tokens (without the secret). */
  router.get("/mcp-tokens", async (req, res) => {
    const token = readSessionCookie(req, cookieConfig);
    const session = await resolveSession(db, token, clock);
    if (!session) {
      res.status(401).json({ error: "not_authenticated" });
      return;
    }

    const rows = await db
      .select({
        id: mcpTokens.id,
        label: mcpTokens.label,
        createdAt: mcpTokens.createdAt,
        expiresAt: mcpTokens.expiresAt,
        lastUsedAt: mcpTokens.lastUsedAt,
        revokedAt: mcpTokens.revokedAt
      })
      .from(mcpTokens)
      .where(eq(mcpTokens.userId, session.userId))
      .orderBy(mcpTokens.createdAt);

    res.status(200).json({ tokens: rows });
  });

  /** Revoke one of the logged-in user's MCP tokens. */
  router.delete("/mcp-tokens/:id", async (req, res) => {
    const token = readSessionCookie(req, cookieConfig);
    const session = await resolveSession(db, token, clock);
    if (!session) {
      res.status(401).json({ error: "not_authenticated" });
      return;
    }

    const ok = await revokeMcpToken(db, {
      userId: session.userId,
      tokenId: req.params.id,
      clock
    });
    if (!ok) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.status(204).end();
  });

  return router;
}
