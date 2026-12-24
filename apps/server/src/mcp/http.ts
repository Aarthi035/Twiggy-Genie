/**
 * The `/mcp` endpoint.
 *
 * `createMcpHandler` deliberately performs **no** validation of its own — not
 * token verification and not Host/Origin validation. So both live here, in
 * order:
 *
 *  1. `hostHeaderValidation` / `originValidation` (from the official Node
 *     adapter) reject a `Host` or `Origin` outside the configured allowlist
 *     with a `403`, which is the DNS-rebinding / cross-site defence the SDK
 *     asks every caller to mount. A public deployment adds its own hostname
 *     through config, so the public domain is allowed.
 *  2. Read the bearer header, resolve it with `verifyMcpToken` (which already
 *     treats unknown, revoked and expired identically), answer 401 with
 *     `WWW-Authenticate` when it fails, and attach the verified owner as
 *     `req.auth` for `toNodeHandler` to forward.
 */
import { hostHeaderValidation, originValidation, toNodeHandler } from "@modelcontextprotocol/node";
import { createMcpHandler, type AuthInfo } from "@modelcontextprotocol/server";
import { Router, type Request } from "express";
import type { AppDeps } from "../deps";
import { verifyMcpToken } from "../auth/mcpTokens";
import { createTwiggyMcpServer } from "./server";

const REALM = 'Bearer realm="twiggy-genie"';

function readBearer(header: string | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match) return null;
  const token = match[1]?.trim() ?? "";
  return token === "" ? null : token;
}

export function createMcpRouter(deps: AppDeps): Router {
  const router = Router();

  const handler = createMcpHandler((ctx) => {
    const userId = ctx.authInfo?.clientId;
    if (!userId) throw new Error("mcp: reached the factory without an authenticated user");
    return createTwiggyMcpServer(deps, userId);
  });

  const nodeHandler = toNodeHandler(handler, {
    onerror: (error) => console.error("[mcp] adapter error", error)
  });

  // 1. DNS-rebinding and cross-site defence. A rejected request is already
  //    answered with 403 by the guard, so we simply stop there.
  const validateHost = hostHeaderValidation(deps.config.allowedHosts);
  const validateOrigin = originValidation(deps.config.allowedOrigins);
  router.use((req, res, next) => {
    if (!validateHost(req, res)) return;
    if (!validateOrigin(req, res)) return;
    next();
  });

  // 2. Bearer authentication.
  router.use(async (req, res, next) => {
    try {
      const token = readBearer(req.headers.authorization);
      if (!token) {
        res
          .status(401)
          .set("WWW-Authenticate", REALM)
          .json({ error: "unauthorized", message: "A bearer token is required." });
        return;
      }

      const owner = await verifyMcpToken(deps.db, token, deps.clock);
      if (!owner) {
        res
          .status(401)
          .set("WWW-Authenticate", `${REALM}, error="invalid_token"`)
          .json({ error: "invalid_token", message: "The bearer token is unknown, expired or revoked." });
        return;
      }

      const authInfo: AuthInfo = { token, clientId: owner.userId, scopes: [] };
      (req as Request & { auth?: AuthInfo }).auth = authInfo;
      next();
    } catch (error) {
      next(error);
    }
  });

  // Streamable HTTP uses POST for requests and GET/DELETE for the stream.
  router.all("/", (req, res, next) => {
    void nodeHandler(req, res, req.body).catch(next);
  });

  return router;
}
