/**
 * POST /api/auth/login
 *
 * Proxies to the API and forwards the `Set-Cookie`, so the httpOnly session
 * cookie is stored on this app's own domain. The browser then only ever talks
 * to us, which is what makes cross-origin login (Vercel -> Render) work.
 */
import { callApi } from "@/lib/api";
import { fromUpstream, jsonError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const payload = await request.json().catch(() => null);
  if (payload === null) return jsonError(400, "invalid_json");

  const result = await callApi("/api/auth/login", { method: "POST", json: payload });
  return fromUpstream(result);
}
