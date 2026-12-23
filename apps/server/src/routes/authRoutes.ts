import { CITY_CENTRES, DIETS, isCity } from "@twiggy/core";
import { Router } from "express";
import { z } from "zod";
import { verifyPassword } from "../auth/passwords";
import { createSession, destroySession, resolveSession } from "../auth/sessions";
import type { AppDeps } from "../deps";
import { clearSessionCookie, readSessionCookie, setSessionCookie } from "../http/cookies";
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

  return router;
}
