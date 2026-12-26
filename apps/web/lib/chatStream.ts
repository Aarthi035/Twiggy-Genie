/**
 * The browser half of one Genie turn.
 *
 * It posts the transcript to `/api/chat` and reads back the AI SDK's UI message
 * stream (server-sent events), turning it into three things the UI needs:
 * streamed text, a tool trace (name, arguments, result and how long each call
 * took) and the one clear error message the server produced.
 */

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
 * The subset of the AI SDK's UI message stream chunks this app reacts to.
 * Everything else (`start`, `start-step`, `finish`, …) is ignored on purpose.
 */
interface UiChunk {
  type: string;
  delta?: string;
  errorText?: string;
  toolCallId?: string;
  toolName?: string;
  input?: unknown;
  output?: unknown;
}

/** Fold one stream chunk into the turn handlers. */
function applyChunk(chunk: UiChunk, handlers: TurnHandlers): void {
  switch (chunk.type) {
    case "text-delta":
      if (typeof chunk.delta === "string") handlers.onText(chunk.delta);
      return;
    case "tool-input-available":
      if (typeof chunk.toolCallId === "string" && typeof chunk.toolName === "string") {
        handlers.onToolCall({
          id: chunk.toolCallId,
          name: chunk.toolName,
          args: chunk.input,
          state: "running",
          startedAt: Date.now()
        });
      }
      return;
    case "tool-output-available":
      if (typeof chunk.toolCallId === "string") {
        handlers.onToolResult({
          id: chunk.toolCallId,
          result: chunk.output,
          isError: isRefusal(chunk.output),
          finishedAt: Date.now()
        });
      }
      return;
    case "tool-output-error":
      if (typeof chunk.toolCallId === "string") {
        handlers.onToolResult({
          id: chunk.toolCallId,
          result: { ok: false, code: "TOOL_ERROR", message: chunk.errorText ?? GENERIC_ERROR },
          isError: true,
          finishedAt: Date.now()
        });
      }
      return;
    case "error":
      handlers.onError(typeof chunk.errorText === "string" ? chunk.errorText : GENERIC_ERROR);
      return;
    default:
      return;
  }
}

/** Read a `data: {json}` SSE body, chunk by chunk, never buffering the whole turn. */
async function readStream(body: ReadableStream<Uint8Array>, handlers: TurnHandlers): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });

    let newline: number;
    while ((newline = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line.startsWith("data:")) continue;
      const payload = line.slice("data:".length).trim();
      if (payload === "" || payload === "[DONE]") continue;

      let chunk: UiChunk;
      try {
        chunk = JSON.parse(payload) as UiChunk;
      } catch {
        continue;
      }
      applyChunk(chunk, handlers);
    }
  }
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
    await readStream(response.body, handlers);
  } catch (error) {
    if ((error as { name?: string } | null)?.name === "AbortError") return;
    handlers.onError(GENERIC_ERROR);
  }
}
