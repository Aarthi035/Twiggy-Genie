import cookieParser from "cookie-parser";
import express, { type ErrorRequestHandler, type Express } from "express";
import type { AppDeps } from "./deps";
import { createRateLimiter } from "./http/rateLimit";
import { createMcpRouter } from "./mcp/http";
import { createAuthRouter } from "./routes/authRoutes";
import { createEvalRouter } from "./routes/evalRoutes";

export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "100kb" }));
  app.use(cookieParser());
  app.use(createRateLimiter(deps.config));

  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.use("/api/auth", createAuthRouter(deps));
  app.use("/api/eval", createEvalRouter(deps));
  app.use("/mcp", createMcpRouter(deps));

  app.use((_req, res) => {
    res.status(404).json({ error: "not_found" });
  });

  const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
    const status = typeof err === "object" && err !== null && "status" in err ? Number(err.status) : 500;
    if (status >= 400 && status < 500) {
      res.status(status).json({ error: "bad_request" });
      return;
    }
    console.error(err);
    res.status(500).json({ error: "internal_error" });
  };
  app.use(errorHandler);

  return app;
}
