import { CITY_CENTRES, DIETS, isCity, rupeesToPaise } from "@twiggy/core";
import { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { issueMcpToken } from "../auth/mcpTokens";
import type { AppDeps } from "../deps";
import { createUser } from "../users";

const evalTokenSchema = z.object({
  diet: z.enum(DIETS),
  allergens: z.array(z.string().min(1).max(40)).max(50).default([]),
  city: z.string().trim().min(1),
  budget: z.number().positive().max(1_000_000).optional()
});

/**
 * POST /api/eval/token
 * Creates a fresh user with the given profile (address at the city centre) and
 * returns a new MCP bearer token. Requires no other credential. Intended for
 * the automated grader.
 */
export function createEvalRouter(deps: AppDeps): Router {
  const { db, config, clock } = deps;
  const router = Router();

  router.post("/token", async (req, res) => {
    const parsed = evalTokenSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "invalid_input", details: parsed.error.flatten() });
      return;
    }
    const input = parsed.data;

    if (!isCity(input.city)) {
      res.status(400).json({ error: "invalid_input", details: { city: [`Unknown city: ${input.city}`] } });
      return;
    }
    const centre = CITY_CENTRES[input.city];

    const user = await createUser(db, {
      email: `eval-${randomUUID()}@twiggy.test`,
      password: randomUUID(),
      diet: input.diet,
      allergens: input.allergens,
      city: input.city,
      line1: `${input.city} city centre`,
      lat: centre.lat,
      lng: centre.lng,
      defaultBudgetPaise: input.budget === undefined ? null : rupeesToPaise(input.budget)
    });

    const issued = await issueMcpToken(db, {
      userId: user.id,
      ttlHours: config.mcpTokenTtlHours,
      label: "eval",
      clock
    });

    res.status(200).json({ token: issued.token });
  });

  return router;
}
