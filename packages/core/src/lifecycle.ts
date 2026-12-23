/**
 * Order lifecycle.
 *
 * PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED.
 *
 * The status is derived from the order's own timestamps (and, when a restart
 * left those blank, from how long ago it was placed), so it is always correct
 * after a redeploy rather than depending on a background job. The pace is
 * configurable so tests can watch an order move through every stage.
 */

export const ORDER_STATUSES = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED"
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export function isOrderStatus(value: string): value is OrderStatus {
  return (ORDER_STATUSES as readonly string[]).includes(value);
}

/** How long after placing each stage begins. */
export interface LifecycleSpeed {
  acceptedAfterMs: number;
  preparingAfterMs: number;
  outForDeliveryAfterMs: number;
  deliveredAfterMs: number;
}

export const DEFAULT_LIFECYCLE_SPEED: LifecycleSpeed = {
  acceptedAfterMs: 60_000,
  preparingAfterMs: 3 * 60_000,
  outForDeliveryAfterMs: 12 * 60_000,
  deliveredAfterMs: 30 * 60_000
};

export interface OrderTimestamps {
  placedAt: Date;
  acceptedAt?: Date | null;
  preparingAt?: Date | null;
  outForDeliveryAt?: Date | null;
  deliveredAt?: Date | null;
  cancelledAt?: Date | null;
}

/** Only a PLACED or ACCEPTED order can still be cancelled. */
export const CANCELABLE_STATUSES: readonly OrderStatus[] = ["PLACED", "ACCEPTED"];

export function deriveStatus(
  order: OrderTimestamps,
  now: Date,
  speed: LifecycleSpeed = DEFAULT_LIFECYCLE_SPEED
): OrderStatus {
  const elapsed = now.getTime() - order.placedAt.getTime();
  if (order.deliveredAt || elapsed >= speed.deliveredAfterMs) return "DELIVERED";
  if (order.outForDeliveryAt || elapsed >= speed.outForDeliveryAfterMs) return "OUT_FOR_DELIVERY";
  if (order.preparingAt || elapsed >= speed.preparingAfterMs) return "PREPARING";
  if (order.acceptedAt || elapsed >= speed.acceptedAfterMs) return "ACCEPTED";
  return "PLACED";
}

/** True when the order has been cancelled (cancellation always wins). */
export function isCancelled(order: OrderTimestamps): boolean {
  return order.cancelledAt !== null && order.cancelledAt !== undefined;
}

/** Cancel is allowed only while the order is still PLACED or ACCEPTED. */
export function canCancel(
  order: OrderTimestamps,
  now: Date,
  speed: LifecycleSpeed = DEFAULT_LIFECYCLE_SPEED
): boolean {
  if (isCancelled(order)) return false;
  return CANCELABLE_STATUSES.includes(deriveStatus(order, now, speed));
}

/** The stage that follows `status`, or null at DELIVERED. */
export function nextTransition(status: OrderStatus): OrderStatus | null {
  const index = ORDER_STATUSES.indexOf(status);
  return index >= 0 && index < ORDER_STATUSES.length - 1 ? (ORDER_STATUSES[index + 1] ?? null) : null;
}
