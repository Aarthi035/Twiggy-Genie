/**
 * POST /api/auth/signup
 *
 * Proxies to the API and forwards the `Set-Cookie`, so signing up logs the
 * visitor in on this app's own domain in one step.
 */
import { callApi } from "@/lib/api";
import { fromUpstream, jsonError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const payload = await request.json().catch(() => null);
  if (payload === null) return jsonError(400, "invalid_json");

  const result = await callApi("/api/auth/signup", { method: "POST", json: payload });
  return fromUpstream(result);
}
