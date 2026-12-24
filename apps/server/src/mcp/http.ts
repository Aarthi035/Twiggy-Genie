/**
 * The `/mcp` endpoint.
 *
 * `createMcpHandler` deliberately performs **no** token verification — it passes
 * `authInfo` through untouched. So the bearer check lives here: read the header,
 * resolve it with `verifyMcpToken` (which already treats unknown, revoked and
 * expired identically), answer 401 with `WWW-Authenticate` when it fails, and
 * attach the verified owner as `req.auth` for `toNodeHandler` to forward.
 */
import { toNodeHandler } from "@modelcontextprotocol/node";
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
