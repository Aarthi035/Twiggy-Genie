/**
 * One-shot MCP call, for the Route Handlers that are not the LLM turn (the cart
 * panel, the preview/confirm gate and order tracking). Connects with the user's
 * token, runs one tool, closes.
 */
import { connectMcp, type McpToolResult } from "./mcp";
import { ensureMcpToken } from "./session";

export type McpCallOutcome =
  | { ok: true; result: McpToolResult }
  | { ok: false; status: number; error: string; message: string };

export async function callMcpOnce(name: string, args: Record<string, unknown>): Promise<McpCallOutcome> {
  const { token } = await ensureMcpToken();
  if (!token) {
    return { ok: false, status: 401, error: "not_authenticated", message: "Your session expired. Please log in again." };
  }

  let session;
  try {
    session = await connectMcp(token);
  } catch (error) {
    console.error("[genie] mcp connect failed", error);
    return {
      ok: false,
      status: 502,
      error: "mcp_unavailable",
      message: "Genie could not reach the ordering service. Please try again."
    };
  }

  try {
    return { ok: true, result: await session.call(name, args) };
  } finally {
    await session.close();
  }
}

/** The stable code an MCP tool error carries, if any. */
export function toolErrorCode(result: McpToolResult): string {
  const data = result.data as { code?: unknown } | null;
  return typeof data?.code === "string" ? data.code : "TOOL_ERROR";
}

/** The message an MCP tool error carries, if any. */
export function toolErrorMessage(result: McpToolResult): string {
  const data = result.data as { message?: unknown } | null;
  if (typeof data?.message === "string") return data.message;
  return result.text || "The request could not be completed.";
}
