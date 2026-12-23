import type { Request, Response } from "express";

export interface SessionCookieConfig {
  name: string;
  isProduction: boolean;
}

function baseOptions(config: SessionCookieConfig) {
  return {
    httpOnly: true as const,
    sameSite: "lax" as const,
    secure: config.isProduction,
    path: "/"
  };
}

export function setSessionCookie(
  res: Response,
  config: SessionCookieConfig,
  token: string,
  expiresAt: Date
): void {
  res.cookie(config.name, token, { ...baseOptions(config), expires: expiresAt });
}

export function clearSessionCookie(res: Response, config: SessionCookieConfig): void {
  res.clearCookie(config.name, baseOptions(config));
}

export function readSessionCookie(req: Request, config: SessionCookieConfig): string {
  const cookies = (req as Request & { cookies?: Record<string, string> }).cookies;
  return cookies?.[config.name] ?? "";
}
