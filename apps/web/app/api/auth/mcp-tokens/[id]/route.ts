/**
 * DELETE /api/auth/mcp-tokens/:id
 *
 * Revokes one of the signed-in user's MCP tokens.
 */
import { callApi } from "@/lib/api";
import { fromUpstream } from "@/lib/http";
import { cookieHeader } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<Response> {
  const { id } = await context.params;
  const result = await callApi(`/api/auth/mcp-tokens/${encodeURIComponent(id)}`, {
    method: "DELETE",
    cookie: await cookieHeader()
  });
  if (result.status === 204) return new Response(null, { status: 204 });
  return fromUpstream(result);
}
