/**
 * Cart rules.
 *
 * One cart, one restaurant. Money is in integer paise and there is no delivery
 * fee, so the total is simply the sum of every line. Mutations come in three
 * modes so the agent can express "add one more", "make it two" and "remove the
 * naan" without us guessing.
 */

import { lineTotalPaise, sumPaise } from "./money";

export type CartMode = "add" | "set" | "remove";

export interface CartLine {
  dishId: string;
  restaurantId: string;
  /** Price snapshot taken when the line was created. */
  unitPricePaise: number;
  quantity: number;
}

export interface CartMutation {
  dishId: string;
  restaurantId: string;
  unitPricePaise: number;
  mode: CartMode;
  /** Defaults to 1. For "set" it is the exact quantity; 0 removes the line. */
  quantity?: number;
}

export type CartErrorCode = "CART_DIFFERENT_RESTAURANT" | "INVALID_QUANTITY";

export interface CartError {
  code: CartErrorCode;
  message: string;
  /** True when the agent should offer to start a fresh cart instead. */
  offersReplaceCart?: boolean;
}

export type CartResult =
  | { ok: true; lines: CartLine[] }
  | { ok: false; error: CartError };

/** The restaurant a cart currently holds, or null when it is empty. */
export function cartRestaurantId(lines: readonly CartLine[]): string | null {
  return lines.length === 0 ? null : (lines[0]?.restaurantId ?? null);
}

/** Cart total in paise. No delivery fee, so this is just the sum of the lines. */
export function cartTotalPaise(lines: readonly CartLine[]): number {
  return sumPaise(lines.map((line) => lineTotalPaise(line.unitPricePaise, line.quantity)));
}

/** Total number of individual items, counting quantities. */
export function cartItemCount(lines: readonly CartLine[]): number {
  return lines.reduce((count, line) => count + line.quantity, 0);
}

/**
 * A stable signature of what the customer is about to buy, including the
 * delivery address. The server hashes this into the confirmation id so a cart
 * that changed between preview and order cannot be placed.
 */
export function cartSignature(lines: readonly CartLine[], address: unknown): string {
  const items = [...lines]
    .map((line) => ({ d: line.dishId, q: line.quantity, p: line.unitPricePaise }))
    .sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
  return JSON.stringify({ items, address, total: cartTotalPaise(lines) });
}

/** How many of a dish are already in the cart. */
export function quantityOf(lines: readonly CartLine[], dishId: string): number {
  return lines.find((line) => line.dishId === dishId)?.quantity ?? 0;
}

/**
 * Apply one mutation. Returns the new lines, or a typed error. Never mutates the
 * input, so a failed call cannot leave a half-changed cart behind.
 */
export function applyCartMutation(lines: readonly CartLine[], mutation: CartMutation): CartResult {
  const quantity = mutation.quantity ?? 1;

  if (!Number.isInteger(quantity) || quantity < 0) {
    return {
      ok: false,
      error: {
        code: "INVALID_QUANTITY",
        message: `Quantity must be a whole number of 0 or more, got ${quantity}.`
      }
    };
  }
  if (mutation.mode === "add" && quantity < 1) {
    return {
      ok: false,
      error: { code: "INVALID_QUANTITY", message: "Adding needs a quantity of at least 1." }
    };
  }

  const currentRestaurant = cartRestaurantId(lines);
  if (
    mutation.mode !== "remove" &&
    currentRestaurant !== null &&
    currentRestaurant !== mutation.restaurantId
  ) {
    return {
      ok: false,
      error: {
        code: "CART_DIFFERENT_RESTAURANT",
        message:
          "Your cart already holds items from another restaurant. Reply to replace the cart, or empty it first.",
        offersReplaceCart: true
      }
    };
  }

  const next = lines.map((line) => ({ ...line }));
  const index = next.findIndex((line) => line.dishId === mutation.dishId);

  if (mutation.mode === "remove") {
    if (index >= 0) next.splice(index, 1);
    return { ok: true, lines: next };
  }

  if (mutation.mode === "set") {
    if (index >= 0) {
      if (quantity === 0) next.splice(index, 1);
      else next[index] = { ...next[index]!, quantity };
    } else if (quantity > 0) {
      next.push({
        dishId: mutation.dishId,
        restaurantId: mutation.restaurantId,
        unitPricePaise: mutation.unitPricePaise,
        quantity
      });
    }
    return { ok: true, lines: next };
  }

  if (index >= 0) {
    const existing = next[index]!;
    next[index] = { ...existing, quantity: existing.quantity + quantity };
  } else {
    next.push({
      dishId: mutation.dishId,
      restaurantId: mutation.restaurantId,
      unitPricePaise: mutation.unitPricePaise,
      quantity
    });
  }
  return { ok: true, lines: next };
}

/** Start a brand new cart containing exactly this item (used by "replace"). */
export function startCartWith(mutation: Omit<CartMutation, "mode">): CartLine[] {
  return [
    {
      dishId: mutation.dishId,
      restaurantId: mutation.restaurantId,
      unitPricePaise: mutation.unitPricePaise,
      quantity: mutation.quantity ?? 1
    }
  ];
}
