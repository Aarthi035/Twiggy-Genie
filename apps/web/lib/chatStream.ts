/**
 * The browser half of one Genie turn.
 *
 * It posts the transcript to `/api/chat` and reads back the AI SDK data
 * stream, turning it into three things the UI needs: streamed text, a tool
 * trace (name, arguments, result and how long each call took) and the one
 * clear error message the server produced.
 */
import { processDataStream } from "ai";

/** One tool call the assistant made, with its timing. */
export interface ToolTraceEntry {
  /** The tool call id, used to pair a result with its call. */
  id: string;
  name: string;
  args: unknown;
  state: "running" | "done";
  result?: unknown;
  /** Whether the tool reported a refusal. */
  isError?: boolean;
  startedAt: number;
  finishedAt?: number;
}

export interface ToolTraceUpdate {
  id: string;
  result: unknown;
  isError?: boolean;
  finishedAt: number;
}

export interface WireMessage {
  role: "user" | "assistant";
  content: string;
}

export interface TurnHandlers {
  onText(delta: string): void;
  onToolCall(entry: ToolTraceEntry): void;
  onToolResult(update: ToolTraceUpdate): void;
  onError(message: string): void;
}

const GENERIC_ERROR = "Genie could not answer just now. Please try again in a moment.";

/** Read a clear message out of a non-2xx JSON body. */
function errorFromBody(body: unknown): string {
  if (body && typeof body === "object" && "message" in body) {
    const message = (body as { message?: unknown }).message;
    if (typeof message === "string" && message.trim() !== "") return message;
  }
  return GENERIC_ERROR;
}

/** A refusal is the shape `place_order` (and any blocked tool) returns. */
function isRefusal(result: unknown): boolean {
  return typeof result === "object" && result !== null && (result as { ok?: unknown }).ok === false;
}

/**
 * Stream one turn. Never throws: every failure is delivered through
 * `handlers.onError` so the chat stays usable.
 */
export async function streamTurn(
  messages: WireMessage[],
  handlers: TurnHandlers,
  signal?: AbortSignal
): Promise<void> {
  let response: Response;
  try {
    response = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages }),
      signal
    });
  } catch (error) {
    if ((error as { name?: string } | null)?.name === "AbortError") return;
    handlers.onError("Could not reach Genie. Check your connection and try again.");
    return;
  }

  if (!response.ok) {
    handlers.onError(errorFromBody(await response.json().catch(() => null)));
    return;
  }
  if (!response.body) {
    handlers.onError(GENERIC_ERROR);
    return;
  }

  try {
    await processDataStream({
      stream: response.body,
      onTextPart: (text: string) => handlers.onText(text),
      onToolCallPart: (part: { toolCallId: string; toolName: string; args: unknown }) =>
        handlers.onToolCall({
          id: part.toolCallId,
          name: part.toolName,
          args: part.args,
          state: "running",
          startedAt: Date.now()
        }),
      onToolResultPart: (part: { toolCallId: string; result: unknown }) =>
        handlers.onToolResult({
          id: part.toolCallId,
          result: part.result,
          isError: isRefusal(part.result),
          finishedAt: Date.now()
        }),
      onErrorPart: (message: unknown) =>
        handlers.onError(typeof message === "string" ? message : GENERIC_ERROR)
    });
  } catch (error) {
    if ((error as { name?: string } | null)?.name === "AbortError") return;
    handlers.onError(GENERIC_ERROR);
  }
}
