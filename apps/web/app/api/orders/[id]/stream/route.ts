/**
 * GET /api/orders/:id/stream
 *
 * Server-Sent Events feed for the order tracker. Order status is derived from
 * timestamps on the server, so polling `track_order` is enough to watch an
 * order move PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED.
 * The stream ends on its own once the order is delivered or cancelled, or after
 * a short safety window.
 */
import { jsonError } from "@/lib/http";
import { callMcpOnce, toolErrorMessage } from "@/lib/mcpCall";
import { readSessionCookie } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const POLL_INTERVAL_MS = 3_000;
const MAX_DURATION_MS = 120_000;
const TERMINAL = new Set(["DELIVERED", "CANCELLED"]);

function sse(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export async function GET(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  if (!(await readSessionCookie())) return jsonError(401, "not_authenticated");

  const { id } = await context.params;
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: string, data: unknown) => controller.enqueue(encoder.encode(sse(event, data)));
      const startedAt = Date.now();
      let lastStatus = "";

      while (!request.signal.aborted && Date.now() - startedAt < MAX_DURATION_MS) {
        const outcome = await callMcpOnce("track_order", { orderId: id });

        if (!outcome.ok) {
          send("error", { message: outcome.message });
          break;
        }
        if (outcome.result.isError) {
          send("error", { message: toolErrorMessage(outcome.result) });
          break;
        }

        const order = outcome.result.data as { status?: string } | null;
        const status = order?.status ?? "";
        if (status !== lastStatus) {
          send("order", order);
          lastStatus = status;
        }

        if (TERMINAL.has(status)) break;
        await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
      }

      send("done", { orderId: id });
      controller.close();
    }
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no"
    }
  });
}
