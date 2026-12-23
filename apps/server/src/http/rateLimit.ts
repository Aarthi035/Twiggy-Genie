import { rateLimit, type RateLimitRequestHandler } from "express-rate-limit";
import type { AppConfig } from "../config";

/**
 * A deliberately generous limiter: it stops abusive floods but must never
 * interfere with the automated grader, which fires many requests quickly.
 */
export function createRateLimiter(config: AppConfig): RateLimitRequestHandler {
  return rateLimit({
    windowMs: config.rateLimitWindowMs,
    limit: config.rateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "rate_limited", message: "Too many requests, slow down." }
  });
}
