/**
 * The code gate, exercised through a real `streamText` turn driven by a mocked
 * model — no network, no provider, no MCP server.
 *
 * The scenario the user asked for: in ONE turn the model tries to call
 * `preview_order` and then `place_order`. The host has not confirmed anything
 * yet, so the wrapped `place_order` must refuse and the MCP server must never
 * be asked to place an order.
 */
import { streamText } from "ai";
import { convertArrayToReadableStream, MockLanguageModelV1 } from "ai/test";
import { describe, expect, it } from "vitest";
import { buildGenieTools } from "../lib/genie";
import type { McpToolDescriptor, McpToolResult } from "../lib/mcp";

const MCP_TOOLS: McpToolDescriptor[] = [
  {
    name: "preview_order",
    description: "Preview the cart without placing it.",
    inputSchema: { type: "object", properties: {} }
  },
  {
    name: "place_order",
    description: "Place the previewed order.",
    inputSchema: { type: "object", properties: { confirmationId: { type: "string" } } }
  }
];

/** The exact return type of a mock model's streaming call. */
type DoStreamResult = Awaited<ReturnType<MockLanguageModelV1["doStream"]>>;
/** One part of that stream (text delta, tool call, finish, …). */
type StreamPart = DoStreamResult["stream"] extends ReadableStream<infer P> ? P : never;

/**
 * A mocked model whose first step tries the given tool calls, then answers with
 * text. The tool calls happen in a SINGLE turn — exactly the case the gate must
 * stop.
 */
function modelTryingInOneTurn(calls: Array<{ id: string; name: string; args: unknown }>): MockLanguageModelV1 {
  let step = 0;
  return new MockLanguageModelV1({
    doStream: async (): Promise<DoStreamResult> => {
      step += 1;
      const parts: StreamPart[] =
        step === 1
          ? [
              ...calls.map((call) => ({
                type: "tool-call" as const,
                toolCallType: "function" as const,
                toolCallId: call.id,
                toolName: call.name,
                args: JSON.stringify(call.args)
              })),
              {
                type: "finish" as const,
                finishReason: "tool-calls" as const,
                usage: { promptTokens: 1, completionTokens: 1 }
              }
            ]
          : [
              { type: "text-delta" as const, textDelta: "Done." },
              { type: "finish" as const, finishReason: "stop" as const, usage: { promptTokens: 1, completionTokens: 1 } }
            ];
      return {
        stream: convertArrayToReadableStream(parts),
        rawCall: { rawPrompt: null, rawSettings: {} }
      };
    }
  });
}

function recordingCaller(): { call: (name: string, args: Record<string, unknown>) => Promise<McpToolResult>; names: string[] } {
  const names: string[] = [];
  return {
    names,
    call: async (name) => {
      names.push(name);
      // A preview issues a real confirmation id; the model does not know it.
      return { isError: false, data: { confirmationId: "server-issued-id" }, text: "ok" };
    }
  };
}

async function runTurn(
  tools: ReturnType<typeof buildGenieTools>,
  model: MockLanguageModelV1
): Promise<Array<{ toolName: string; result: unknown }>> {
  const result = streamText({
    model,
    system: "You are Genie.",
    messages: [{ role: "user", content: "order me a biryani" }],
    tools,
    maxSteps: 8
  });
  // Force the multi-step loop to run to completion, then inspect every step.
  await result.consumeStream();
  const steps = await result.steps;
  return steps.flatMap((step) => step.toolResults) as Array<{ toolName: string; result: unknown }>;
}

describe("the place_order code gate", () => {
  it("refuses place_order when preview and place happen in the same turn (no MCP call)", async () => {
    const { call, names } = recordingCaller();
    const tools = buildGenieTools(MCP_TOOLS, call, { allow: false, confirmationId: null });
    const model = modelTryingInOneTurn([
      { id: "c1", name: "preview_order", args: {} },
      { id: "c2", name: "place_order", args: { confirmationId: "guessed-id" } }
    ]);

    const results = await runTurn(tools, model);

    // Only the preview reached the MCP server; the order never did.
    expect(names).toEqual(["preview_order"]);

    const placeResult = results.find((r) => r.toolName === "place_order");
    expect(placeResult?.result).toMatchObject({ ok: false, code: "CONFIRMATION_REQUIRED" });
  });

  it("also refuses when the model guesses a confirmation id instead of the server's", async () => {
    const { call, names } = recordingCaller();
    const tools = buildGenieTools(MCP_TOOLS, call, { allow: true, confirmationId: "server-issued-id" });
    const model = modelTryingInOneTurn([{ id: "c1", name: "place_order", args: { confirmationId: "guessed-id" } }]);

    const results = await runTurn(tools, model);

    expect(names).toEqual([]);
    expect(results.find((r) => r.toolName === "place_order")?.result).toMatchObject({
      ok: false,
      code: "CONFIRMATION_MISMATCH"
    });
  });

  it("places the order only when the gate allows it with the host's id", async () => {
    const { call, names } = recordingCaller();
    const tools = buildGenieTools(MCP_TOOLS, call, { allow: true, confirmationId: "server-issued-id" });
    const model = modelTryingInOneTurn([
      { id: "c1", name: "place_order", args: { confirmationId: "server-issued-id" } }
    ]);

    const results = await runTurn(tools, model);

    expect(names).toEqual(["place_order"]);
    expect(results.find((r) => r.toolName === "place_order")?.result).toMatchObject({ ok: true });
  });
});
