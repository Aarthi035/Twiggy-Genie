"use client";

import { formatPaise } from "@twiggy/core";
import { useCallback, useEffect, useState } from "react";
import type { Cart, Order, OrderPreview } from "@/lib/types";
import OrderTracker from "./OrderTracker";

type Busy = null | "cart" | "preview" | "confirm";

interface Props {
  /** Bumped by the workspace after every chat turn, to refetch the cart. */
  refreshKey: number;
  /** The order being tracked, if any. */
  activeOrder: Order | null;
  onOrderPlaced: (order: Order) => void;
  onClearOrder: () => void;
}

async function readJson(response: Response): Promise<Record<string, unknown> | null> {
  return (await response.json().catch(() => null)) as Record<string, unknown> | null;
}

/**
 * The live cart panel.
 *
 * It always reads the real server cart through `/api/cart` (which calls the MCP
 * `view_cart` tool), so what the customer sees is what the agent and checkout
 * act on. Placing an order goes through the host's own gate endpoints only:
 * `POST /api/order/preview` arms a signed confirmation, `POST /api/order/confirm`
 * spends it. A second confirmation is required for over-budget or over-Rs-2,000
 * orders.
 */
export default function CartPanel({ refreshKey, activeOrder, onOrderPlaced, onClearOrder }: Props) {
  const [cart, setCart] = useState<Cart | null>(null);
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [needsSecond, setNeedsSecond] = useState(false);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);

  const loadCart = useCallback(async () => {
    setBusy("cart");
    try {
      const response = await fetch("/api/cart", { cache: "no-store" });
      if (response.status === 401) {
        setCart(null);
        return;
      }
      const body = await readJson(response);
      if (!response.ok) {
        setError((body?.message as string | undefined) ?? "Could not load your cart.");
        return;
      }
      setCart(body?.cart as Cart);
      setError(null);
    } finally {
      setBusy((value) => (value === "cart" ? null : value));
    }
  }, []);

  useEffect(() => {
    void loadCart();
  }, [loadCart, refreshKey]);

  // Any cart change invalidates a preview that was armed against the old cart.
  useEffect(() => {
    setPreview(null);
    setNeedsSecond(false);
  }, [refreshKey]);

  const requestPreview = useCallback(async () => {
    setBusy("preview");
    setError(null);
    try {
      const response = await fetch("/api/order/preview", { method: "POST" });
      const body = await readJson(response);
      if (!response.ok) {
        setError((body?.message as string | undefined) ?? "Could not preview the order.");
        return;
      }
      setPreview(body?.preview as OrderPreview);
      setNeedsSecond(body?.requiresSecondConfirmation === true);
    } finally {
      setBusy(null);
    }
  }, []);

  const confirmOrder = useCallback(
    async (step: "first" | "second") => {
      setBusy("confirm");
      setError(null);
      try {
        const response = await fetch("/api/order/confirm", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ step })
        });
        const body = await readJson(response);

        if (response.ok && body?.ok === true) {
          onOrderPlaced(body.order as Order);
          setPreview(null);
          setNeedsSecond(false);
          void loadCart();
          return;
        }

        // The host is asking for the second, explicit confirmation.
        if (body?.requiresSecondConfirmation === true) {
          setNeedsSecond(true);
          setError((body.message as string | undefined) ?? "Please confirm once more.");
          return;
        }

        setError((body?.message as string | undefined) ?? "Could not place the order.");
        if (response.status === 409) {
          // The confirmation is dead (expired, used or the cart changed): the
          // customer must review a fresh preview.
          setPreview(null);
          setNeedsSecond(false);
        }
      } finally {
        setBusy(null);
      }
    },
    [loadCart, onOrderPlaced]
  );

  return (
    <section className="card flex h-full flex-col overflow-hidden">
      <header className="flex items-center justify-between border-b border-neutral-800 px-4 py-3">
        <h2 className="text-sm font-semibold text-neutral-100">Your cart</h2>
        <button
          type="button"
          className="text-xs text-neutral-400 transition hover:text-neutral-200"
          onClick={() => void loadCart()}
          disabled={busy === "cart"}
        >
          {busy === "cart" ? "Refreshing…" : "Refresh"}
        </button>
      </header>

      <div className="flex-1 overflow-y-auto px-4 py-3">
        {activeOrder ? (
          <OrderTracker initial={activeOrder} onDismiss={onClearOrder} />
        ) : (
          <div className="space-y-4">
            {cart === null && <p className="text-sm text-neutral-500">Loading your cart…</p>}

            {cart?.empty === true && (
              <p className="text-sm text-neutral-500">Your cart is empty. Ask Genie to find something you will like.</p>
            )}

            {cart && cart.empty === false && (
              <div className="space-y-3">
                <p className="text-xs uppercase tracking-wide text-neutral-400">{cart.restaurantName}</p>
                <ul className="space-y-2">
                  {cart.lines.map((line) => (
                    <li key={line.dishId} className="flex items-start justify-between gap-3 text-sm">
                      <span className="text-neutral-200">
                        <span className="text-neutral-400">{line.quantity} × </span>
                        {line.name}
                      </span>
                      <span className="shrink-0 text-neutral-300">{formatPaise(line.lineTotalPaise)}</span>
                    </li>
                  ))}
                </ul>

                <div className="flex items-center justify-between border-t border-neutral-800 pt-2 text-sm">
                  <span className="text-neutral-400">
                    {cart.itemCount} item{cart.itemCount === 1 ? "" : "s"}
                    {cart.etaMinutes === null ? "" : ` · ETA ${cart.etaMinutes} min`}
                  </span>
                  <span className="font-semibold text-neutral-100">{formatPaise(cart.totalPaise)}</span>
                </div>

                <p className="text-xs text-neutral-500">
                  To {cart.address.line1}, {cart.address.city}
                </p>
              </div>
            )}

            {error && (
              <p className="rounded-lg border border-amber-900/60 bg-amber-950/30 px-3 py-2 text-xs text-amber-300">
                {error}
              </p>
            )}

            {preview && (
              <div className="space-y-3 rounded-lg border border-brand/40 bg-brand/5 p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-brand">Review &amp; confirm</p>
                <p className="text-sm text-neutral-200">{preview.summary}</p>
                <ul className="space-y-1 text-sm">
                  {preview.lines.map((line) => (
                    <li key={line.dishId} className="flex justify-between gap-3">
                      <span className="text-neutral-300">
                        {line.quantity} × {line.name}
                      </span>
                      <span className="text-neutral-400">{formatPaise(line.lineTotalPaise)}</span>
                    </li>
                  ))}
                </ul>
                <div className="flex items-center justify-between border-t border-neutral-800 pt-2 text-sm">
                  <span className="text-neutral-400">
                    Total · ETA {preview.etaMinutes} min
                  </span>
                  <span className="font-semibold text-neutral-100">{formatPaise(preview.totalPaise)}</span>
                </div>
                <p className="text-xs text-neutral-500">
                  To {preview.address.line1}, {preview.address.city}
                </p>

                {(preview.overBudget || preview.requiresExtraConfirmation) && (
                  <p className="text-xs text-amber-300">
                    {preview.overBudget ? "Over your saved budget. " : ""}
                    {preview.requiresExtraConfirmation ? "Over Rs 2,000. " : ""}
                    You will be asked to confirm once more.
                  </p>
                )}

                {needsSecond ? (
                  <button
                    type="button"
                    className="btn-primary w-full"
                    onClick={() => void confirmOrder("second")}
                    disabled={busy === "confirm"}
                  >
                    {busy === "confirm" ? "Placing…" : "Yes, place it anyway"}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn-primary w-full"
                    onClick={() => void confirmOrder("first")}
                    disabled={busy === "confirm"}
                  >
                    {busy === "confirm" ? "Placing…" : "Confirm order"}
                  </button>
                )}

                <button
                  type="button"
                  className="w-full text-xs text-neutral-400 transition hover:text-neutral-200"
                  onClick={() => {
                    setPreview(null);
                    setNeedsSecond(false);
                    setError(null);
                  }}
                  disabled={busy !== null}
                >
                  Not yet
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {!activeOrder && !preview && (
        <footer className="border-t border-neutral-800 p-4">
          <button
            type="button"
            className="btn-primary w-full"
            onClick={() => void requestPreview()}
            disabled={busy !== null || !cart || cart.empty === true}
          >
            {busy === "preview" ? "Checking…" : "Review & confirm"}
          </button>
        </footer>
      )}
    </section>
  );
}
