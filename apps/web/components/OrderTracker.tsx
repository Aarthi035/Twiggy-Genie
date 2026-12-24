"use client";

import { formatPaise } from "@twiggy/core";
import { useEffect, useState } from "react";
import type { Order } from "@/lib/types";

/** The happy-path lifecycle. CANCELLED is handled separately. */
const STEPS = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;

const LABELS: Record<string, string> = {
  PLACED: "Placed",
  ACCEPTED: "Accepted",
  PREPARING: "Preparing",
  OUT_FOR_DELIVERY: "Out for delivery",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled"
};

function stepIndex(status: string): number {
  return STEPS.indexOf(status as (typeof STEPS)[number]);
}

/**
 * Watches one order through the SSE feed. The server pushes an `order` event
 * whenever the status changes, so the tracker updates itself without polling
 * from the browser.
 */
export default function OrderTracker({ initial, onDismiss }: { initial: Order; onDismiss: () => void }) {
  const [order, setOrder] = useState<Order>(initial);
  const [live, setLive] = useState(false);

  useEffect(() => {
    setOrder(initial);
  }, [initial]);

  useEffect(() => {
    const source = new EventSource(`/api/orders/${encodeURIComponent(order.orderId)}/stream`);

    const stop = () => {
      source.close();
      setLive(false);
    };

    source.addEventListener("open", () => setLive(true));
    source.addEventListener("order", (event) => {
      try {
        setOrder(JSON.parse((event as MessageEvent).data) as Order);
      } catch {
        /* ignore a malformed frame and keep the last good state */
      }
    });
    source.addEventListener("done", stop);
    source.addEventListener("error", () => setLive(false));

    return () => source.close();
    // Reconnect only when we switch to a different order.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order.orderId]);

  const current = stepIndex(order.status);
  const cancelled = order.status === "CANCELLED";

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-wide text-neutral-400">Order</p>
          <p className="font-mono text-sm text-neutral-200">{order.orderId}</p>
          <p className="mt-1 text-sm text-neutral-400">
            {order.restaurantName} · {formatPaise(order.totalPaise)}
            {order.etaMinutes === null ? "" : ` · ETA ${order.etaMinutes} min`}
          </p>
        </div>
        <span className={`chip ${cancelled ? "border-red-800 text-red-300" : "border-brand/60 text-brand"}`}>
          {live && !cancelled ? "live" : LABELS[order.status] ?? order.status}
        </span>
      </div>

      <ol className="space-y-2">
        {STEPS.map((step, index) => {
          const reached = cancelled ? index === 0 : index <= current;
          const active = !cancelled && index === current;
          return (
            <li key={step} className="flex items-center gap-3">
              <span
                className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                  active ? "bg-brand ring-4 ring-brand/20" : reached ? "bg-brand/70" : "bg-neutral-700"
                }`}
              />
              <span className={`text-sm ${reached ? "text-neutral-100" : "text-neutral-500"}`}>
                {LABELS[step]}
              </span>
            </li>
          );
        })}
      </ol>

      {cancelled && <p className="text-sm text-red-300">This order was cancelled.</p>}

      <div className="rounded-lg border border-neutral-800 bg-neutral-950/60 p-3">
        <p className="mb-2 text-xs uppercase tracking-wide text-neutral-400">Items</p>
        <ul className="space-y-1 text-sm">
          {order.lines.map((line) => (
            <li key={line.dishId} className="flex justify-between gap-3">
              <span className="text-neutral-300">
                {line.quantity} × {line.name}
              </span>
              <span className="text-neutral-400">{formatPaise(line.lineTotalPaise)}</span>
            </li>
          ))}
        </ul>
        <p className="mt-2 border-t border-neutral-800 pt-2 text-xs text-neutral-400">
          Delivering to {order.address.line1}, {order.address.city}
        </p>
      </div>

      <button type="button" className="btn-ghost w-full" onClick={onDismiss}>
        Order something else
      </button>
    </div>
  );
}
