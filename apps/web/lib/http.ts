/** Small helpers shared by the Route Handlers. */
import { NextResponse } from "next/server";
import type { UpstreamResult } from "./api";

/** A JSON error the UI can show directly. */
export function jsonError(status: number, error: string, message?: string): NextResponse {
  return NextResponse.json(message === undefined ? { error } : { error, message }, { status });
}

/**
 * Turn an upstream response into a browser response, forwarding every
 * `Set-Cookie` so the session cookie ends up on this app's own domain.
 */
export function fromUpstream(
  result: UpstreamResult,
  overrides: { status?: number; body?: unknown } = {}
): NextResponse {
  const body = overrides.body ?? result.body ?? { error: "upstream_error", message: result.text };
  const response = NextResponse.json(body, { status: overrides.status ?? result.status });
  for (const cookie of result.setCookies) response.headers.append("set-cookie", cookie);
  return response;
}

/** The `Set-Cookie` values from an upstream response, as a list. */
export function cookiesFrom(result: UpstreamResult): string[] {
  return result.setCookies;
}
