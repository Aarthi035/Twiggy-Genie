/**
 * Tool result shapes.
 *
 * Every tool answers with `structuredContent` (the machine-readable payload) and
 * one short text line (a summary the model can repeat verbatim). Refusals come
 * back as `isError: true` with the same stable code the service layer raised.
 */
import { ToolError } from "./errors";

/**
 * These are `type` aliases rather than `interface`s on purpose. The SDK's
 * `CallToolResult` is a zod-inferred type carrying a string index signature
 * (`{ [x: string]: unknown; ... }`), and TypeScript only grants an *implicit*
 * index signature to object-literal type aliases. Declaring them as interfaces
 * makes every `registerTool` callback fail to typecheck.
 */
export type ToolText = {
  type: "text";
  text: string;
};

export type ToolSuccess<T> = {
  content: ToolText[];
  structuredContent: T;
  isError?: false;
};

export type ToolFailure = {
  content: ToolText[];
  structuredContent: Record<string, unknown>;
  isError: true;
};

export type ToolResult<T> = ToolSuccess<T> | ToolFailure;

export function ok<T>(structuredContent: T, text: string): ToolSuccess<T> {
  return { content: [{ type: "text", text }], structuredContent };
}

export function fail(error: ToolError): ToolFailure {
  const text = error.nextStep
    ? `${error.code}: ${error.message} Next step: ${error.nextStep}`
    : `${error.code}: ${error.message}`;

  return {
    content: [{ type: "text", text }],
    structuredContent: {
      ok: false,
      code: error.code,
      message: error.message,
      ...(error.nextStep ? { nextStep: error.nextStep } : {}),
      ...(error.details ? { details: error.details } : {})
    },
    isError: true
  };
}

/**
 * Run one tool body. A `ToolError` becomes a clean refusal; anything else is
 * logged and reported as INTERNAL_ERROR so the transport never sees a 500.
 */
export async function runTool<T>(
  fn: () => Promise<ToolSuccess<T>>
): Promise<ToolResult<T>> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof ToolError) return fail(error);
    console.error("[mcp] unexpected tool failure", error);
    return fail(
      new ToolError("INTERNAL_ERROR", "Something went wrong on our side. Please try again.")
    );
  }
}
