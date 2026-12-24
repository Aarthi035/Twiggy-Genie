/**
 * POST /api/chat
 *
 * One Genie turn. The flow, in order:
 *  1. require a session,
 *  2. make sure the MCP token cookie exists,
 *  3. read the host-owned pending confirmation (from earlier turns only),
 *  4. run the gate for THIS turn and hand the result to the toolset,
 *  5. stream the answer with the MCP tools bridged in.
 *
 * Step 4 is the whole point: `place_order` is wrapped by the gate, so a model
 * that tries to preview and place in one turn is refused in code. Nothing about
 * the model decides whether an order may be placed.
 */
import { convertToCoreMessages, streamText } from "ai";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { COOKIE } from "@/lib/env";
import { canPlaceOrder } from "@/lib/gate";
import { buildGenieTools, confirmationInstruction, GENIE_SYSTEM_PROMPT } from "@/lib/genie";
import { jsonError } from "@/lib/http";
import { describeLlmError, resolveModel } from "@/lib/llm";
import { connectMcp } from "@/lib/mcp";
import { verifyPending } from "@/lib/pending";
import { ensureMcpToken, readSessionCookie } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface ChatMessage {
  role: "system" | "user" | "assistant" | "data";
  content: string;
  id?: string;
}

interface ChatBody {
  messages?: ChatMessage[];
}

/** The last user message's text, for gate classification. */
function lastUserText(messages: ChatMessage[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message && message.role === "user" && typeof message.content === "string") return message.content;
  }
  return "";
}

export async function POST(request: Request): Promise<Response> {
  const session = await readSessionCookie();
  if (!session) return jsonError(401, "not_authenticated", "Please log in again.");

  const payload = (await request.json().catch(() => null)) as ChatBody | null;
  const messages = payload?.messages;
  if (!Array.isArray(messages) || messages.length === 0) return jsonError(400, "no_messages");

  const { token, setCookie } = await ensureMcpToken();
  if (!token) return jsonError(401, "not_authenticated", "Your session expired. Please log in again.");

  let model;
  try {
    model = resolveModel();
  } catch (error) {
    const failure = describeLlmError(error);
    return jsonError(failure.status, "llm_config", failure.message);
  }

  // The gate reads state written by EARLIER turns only. The cookies are read
  // before the model runs, so a preview produced in this same turn cannot
  // unlock place_order.
  const store = await cookies();
  const pending = verifyPending(store.get(COOKIE.pending)?.value);
  const decision = canPlaceOrder({
    pending,
    uiConfirmed: false,
    message: lastUserText(messages),
    now: Date.now()
  });

  let mcp;
  try {
    mcp = await connectMcp(token);
  } catch (error) {
    console.error("[genie] mcp connect failed", error);
    return jsonError(502, "mcp_unavailable", "Genie could not reach the ordering service. Please try again.");
  }

  const tools = buildGenieTools(mcp.tools, mcp.call, {
    allow: decision.allow,
    confirmationId: pending?.confirmationId ?? null
  });

  // When the gate approved this turn, tell the model the one confirmation id
  // it may use. The id comes from the host's signed cookie, never from the
  // model, so it cannot be guessed or forged.
  const system =
    decision.allow && pending
      ? GENIE_SYSTEM_PROMPT + confirmationInstruction(pending.confirmationId)
      : GENIE_SYSTEM_PROMPT;

  const result = streamText({
    model,
    system,
    messages: convertToCoreMessages(messages as Array<Omit<ChatMessage, "id">>),
    tools,
    maxSteps: 8,
    maxRetries: 2,
    onError: ({ error }) => console.error("[genie] model error", error),
    onFinish: () => {
      void mcp.close();
    }
  });

  const response = result.toDataStreamResponse({
    getErrorMessage: (error) => describeLlmError(error).message
  });
  if (setCookie) response.headers.append("set-cookie", setCookie);
  return response;
}
