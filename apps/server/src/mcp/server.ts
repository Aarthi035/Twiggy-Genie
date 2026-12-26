/**
 * The Twiggy Genie MCP server: exactly eight tools, all thin wrappers around
 * `./service` (which in turn calls `packages/core`).
 *
 * Nothing here re-implements a rule. Each tool loads the authenticated user's
 * context, calls one service function, and shapes the answer into
 * `structuredContent` plus one short text line.
 */
import { DIETS, formatPaise, rupeesToPaise } from "@twiggy/core";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { AppConfig } from "../config";
import type { Clock } from "../clock";
import type { Database } from "../db/client";
import { withRetry } from "../db/retry";
import { ok, runTool, type ToolResult, type ToolSuccess } from "./results";
import {
  addToCart,
  cancelOrder,
  getMenu,
  loadUserContext,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  viewCart,
  type UserContext
} from "./service";

export interface McpDeps {
  db: Database;
  clock: Clock;
  config: AppConfig;
}

export const MCP_TOOL_NAMES = [
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order"
] as const;

/* ------------------------------------------------------------------ */
/* Shared schema pieces                                                */
/* ------------------------------------------------------------------ */

/** Request-only tightening. It can never loosen the profile. */
const tighteningFields = {
  diet: z
    .enum(DIETS)
    .optional()
    .describe("Optional diet for this request only. Only ever stricter than the profile."),
  allergens: z
    .array(z.string().min(1).max(40))
    .max(50)
    .optional()
    .describe("Optional extra allergens for this request only. Only ever adds restrictions.")
};

const cartLineSchema = z.object({
  dishId: z.string(),
  name: z.string(),
  quantity: z.number().int(),
  unitPricePaise: z.number().int(),
  lineTotalPaise: z.number().int()
});

const addressSchema = z.object({ line1: z.string(), city: z.string() });

const searchOutput = z.object({
  count: z.number().int(),
  restaurants: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      cuisine: z.string(),
      city: z.string(),
      rating: z.number(),
      priceBand: z.number().int(),
      distanceKm: z.number(),
      etaMinutes: z.number().int(),
      isOpenNow: z.boolean(),
      safeDishCount: z.number().int()
    })
  )
});

const menuOutput = z.object({
  restaurantId: z.string(),
  restaurantName: z.string(),
  city: z.string(),
  cuisine: z.string(),
  isOpenNow: z.boolean(),
  dishes: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      vegType: z.string(),
      jainFriendly: z.boolean(),
      spiceLevel: z.number().int(),
      pricePaise: z.number().int(),
      priceRupees: z.number(),
      prepMinutes: z.number().int(),
      rating: z.number(),
      allergens: z.array(z.string())
    })
  ),
  blockedCount: z.number().int(),
  blocked: z.array(z.object({ id: z.string(), name: z.string(), codes: z.array(z.string()) }))
});

const cartOutput = z.object({
  empty: z.boolean(),
  cartId: z.string().nullable(),
  restaurantId: z.string().nullable(),
  restaurantName: z.string().nullable(),
  lines: z.array(cartLineSchema),
  itemCount: z.number().int(),
  totalPaise: z.number().int(),
  totalRupees: z.number(),
  etaMinutes: z.number().int().nullable(),
  address: addressSchema
});

const previewOutput = z.object({
  confirmationId: z.string(),
  expiresAt: z.string(),
  restaurantId: z.string(),
  restaurantName: z.string(),
  lines: z.array(cartLineSchema),
  itemCount: z.number().int(),
  totalPaise: z.number().int(),
  totalRupees: z.number(),
  budgetPaise: z.number().int().nullable(),
  overBudget: z.boolean(),
  requiresExtraConfirmation: z.boolean(),
  /**
   * The spec names this field in snake_case, so it is emitted too. Both keys
   * always carry the same value.
   */
  requires_extra_confirmation: z.boolean(),
  exceedsRequestLimit: z.boolean(),
  acknowledgementsRequired: z.array(z.string()),
  etaMinutes: z.number().int(),
  address: addressSchema,
  summary: z.string()
});

const orderOutput = z.object({
  orderId: z.string(),
  status: z.string(),
  isCancelled: z.boolean(),
  totalPaise: z.number().int(),
  totalRupees: z.number(),
  placedAt: z.string(),
  etaMinutes: z.number().int().nullable(),
  restaurantId: z.string(),
  restaurantName: z.string(),
  lines: z.array(cartLineSchema),
  address: addressSchema
});

/* ------------------------------------------------------------------ */
/* Server factory                                                      */
/* ------------------------------------------------------------------ */

/**
 * Build a server bound to one authenticated user. Called once per HTTP request
 * (the handler is stateless), so the user id can never leak between callers.
 */
export function createTwiggyMcpServer(deps: McpDeps, userId: string): McpServer {
  const server = new McpServer({ name: "twiggy-genie", version: "0.1.0" });
  const services = { db: deps.db, clock: deps.clock, config: deps.config };

  const asUser = <T>(
    fn: (user: UserContext) => Promise<ToolSuccess<T>>
  ): Promise<ToolResult<T>> => runTool(async () => fn(await loadUserContext(deps.db, userId)));

  // Same as asUser, but retries the whole body on a transient connection drop.
  // Only used by read-only tools: a retry can never change any state, so it is
  // safe to repeat. Mutating tools (add_to_cart, place_order, cancel_order,
  // preview_order) stay on `asUser` and are never retried.
  const asUserRead = <T>(
    fn: (user: UserContext) => Promise<ToolSuccess<T>>
  ): Promise<ToolResult<T>> => runTool(() => withRetry(async () => fn(await loadUserContext(deps.db, userId))));

  server.registerTool(
    "search_restaurants",
    {
      title: "Search restaurants",
      description:
        "Find restaurants that can serve this customer right now. Filters by city, cuisine, text, veg, spice level, max price per dish, rating and ETA. Only restaurants with at least one dish that passes the customer's diet and allergen rules are returned. Never returns restaurant descriptions.",
      inputSchema: z.object({
        city: z.string().optional().describe("City to search. Defaults to the customer's city."),
        cuisine: z.string().optional(),
        query: z.string().max(80).optional().describe("Free text matched against restaurant name and cuisine only."),
        veg: z.boolean().optional().describe("Only count dishes that are vegetarian."),
        maxSpiceLevel: z.number().int().min(0).max(5).optional(),
        maxPrice: z.number().positive().optional().describe("Maximum price per dish, in rupees."),
        minRating: z.number().min(0).max(5).optional(),
        maxEtaMinutes: z.number().int().positive().optional(),
        limit: z.number().int().min(1).max(25).optional(),
        ...tighteningFields
      }),
      outputSchema: searchOutput,
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    (args) =>
      asUserRead(async (user) => {
        const result = await searchRestaurants(services, user, {
          city: args.city,
          cuisine: args.cuisine,
          query: args.query,
          veg: args.veg,
          maxSpiceLevel: args.maxSpiceLevel,
          maxPricePaise: args.maxPrice === undefined ? undefined : rupeesToPaise(args.maxPrice),
          minRating: args.minRating,
          maxEtaMinutes: args.maxEtaMinutes,
          limit: args.limit,
          diet: args.diet,
          allergens: args.allergens
        });
        return ok(
          result,
          result.count === 0
            ? "No restaurants matched."
            : `Found ${result.count} restaurant(s). Top: ${result.restaurants[0]?.name ?? ""}.`
        );
      })
  );

  server.registerTool(
    "get_menu",
    {
      title: "Get menu",
      description:
        "List the dishes at one restaurant. Dishes that break the customer's diet or allergen rules are withheld (or reported as blocked when include_blocked is true) so they are never suggested. Never returns restaurant descriptions.",
      inputSchema: z.object({
        restaurantId: z.string().min(1),
        veg: z.boolean().optional(),
        maxSpiceLevel: z.number().int().min(0).max(5).optional(),
        maxPrice: z.number().positive().optional().describe("Maximum price per dish, in rupees."),
        includeBlocked: z.boolean().optional().describe("Also list blocked dishes with their reason codes."),
        ...tighteningFields
      }),
      outputSchema: menuOutput,
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    (args) =>
      asUserRead(async (user) => {
        const result = await getMenu(services, user, {
          restaurantId: args.restaurantId,
          veg: args.veg,
          maxSpiceLevel: args.maxSpiceLevel,
          maxPricePaise: args.maxPrice === undefined ? undefined : rupeesToPaise(args.maxPrice),
          includeBlocked: args.includeBlocked,
          diet: args.diet,
          allergens: args.allergens
        });
        return ok(
          result,
          `${result.restaurantName}: ${result.dishes.length} safe dish(es)${result.blockedCount > 0 ? `, ${result.blockedCount} withheld` : ""}${result.isOpenNow ? "" : " (closed right now)"}.`
        );
      })
  );

  server.registerTool(
    "add_to_cart",
    {
      title: "Add to cart",
      description:
        "Add, set or remove a dish in the customer's cart. mode 'add' increases by quantity, 'set' makes the quantity exact (0 removes), 'remove' deletes the line. Refuses dishes that break the diet or allergen rules and refuses closed restaurants. One restaurant per cart.",
      inputSchema: z.object({
        dishId: z.string().min(1),
        mode: z.enum(["add", "set", "remove"]).default("add"),
        quantity: z.number().int().min(0).max(50).optional().describe("Defaults to 1."),
        ...tighteningFields
      }),
      outputSchema: cartOutput,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
    },
    (args) =>
      asUser(async (user) => {
        const cart = await addToCart(services, user, {
          dishId: args.dishId,
          mode: args.mode,
          quantity: args.quantity,
          diet: args.diet,
          allergens: args.allergens
        });
        return ok(
          cart,
          `Cart now has ${cart.itemCount} item(s), total ${formatPaise(cart.totalPaise)}${cart.etaMinutes === null ? "" : `, ETA ${cart.etaMinutes} min`}.`
        );
      })
  );

  server.registerTool(
    "view_cart",
    {
      title: "View cart",
      description: "Read the customer's current cart with names, quantities, prices, total, ETA and delivery address.",
      inputSchema: z.object({}),
      outputSchema: cartOutput,
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    () =>
      asUserRead(async (user) => {
        const cart = await viewCart(services, user);
        return ok(
          cart,
          cart.empty
            ? "The cart is empty."
            : `Cart: ${cart.itemCount} item(s) from ${cart.restaurantName ?? "unknown"}, total ${formatPaise(cart.totalPaise)}.`
        );
      })
  );

  server.registerTool(
    "preview_order",
    {
      title: "Preview order",
      description:
        "Re-check the cart against every guardrail, then return a 5-minute confirmation id together with the total, ETA and any acknowledgements the order needs. Must be called (and shown to the customer) before place_order.",
      inputSchema: z.object({
        budget: z.number().positive().optional().describe("A spend limit stated in this request, in rupees. Hard filter."),
        ...tighteningFields
      }),
      outputSchema: previewOutput,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
    },
    (args) =>
      asUser(async (user) => {
        const preview = await previewOrder(services, user, {
          budgetPaise: args.budget === undefined ? undefined : rupeesToPaise(args.budget),
          diet: args.diet,
          allergens: args.allergens
        });
        const acks =
          preview.acknowledgementsRequired.length === 0
            ? ""
            : ` Requires: ${preview.acknowledgementsRequired.join(", ")}.`;
        return ok(
          { ...preview, requires_extra_confirmation: preview.requiresExtraConfirmation },
          `${preview.summary} Confirmation id ${preview.confirmationId} expires ${preview.expiresAt}.${acks}`
        );
      })
  );

  server.registerTool(
    "place_order",
    {
      title: "Place order",
      description:
        "Place the previewed order. Requires the confirmation id from preview_order; it must be unexpired, unused and the cart must not have changed. Orders above the customer's budget need acknowledge_over_budget, and orders above ₹2,000 need acknowledge_high_value.",
      inputSchema: z.object({
        confirmationId: z.string().min(1),
        // The spec uses snake_case for these two flags; the camelCase spelling
        // is accepted too so either client convention works.
        acknowledge_over_budget: z.boolean().optional(),
        acknowledge_high_value: z.boolean().optional(),
        acknowledgeOverBudget: z.boolean().optional(),
        acknowledgeHighValue: z.boolean().optional(),
        ...tighteningFields
      }),
      outputSchema: orderOutput,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false }
    },
    (args) =>
      asUser(async (user) => {
        const order = await placeOrder(services, user, {
          confirmationId: args.confirmationId,
          acknowledgeOverBudget: args.acknowledge_over_budget ?? args.acknowledgeOverBudget,
          acknowledgeHighValue: args.acknowledge_high_value ?? args.acknowledgeHighValue,
          diet: args.diet,
          allergens: args.allergens
        });
        return ok(
          order,
          `Order ${order.orderId} placed from ${order.restaurantName}, total ${formatPaise(order.totalPaise)}, status ${order.status}.`
        );
      })
  );

  server.registerTool(
    "track_order",
    {
      title: "Track order",
      description: "Read one of the customer's orders and its current status (PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY, DELIVERED or CANCELLED).",
      inputSchema: z.object({ orderId: z.string().min(1) }),
      outputSchema: orderOutput,
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    (args) =>
      asUserRead(async (user) => {
        const order = await trackOrder(services, user, args.orderId);
        return ok(order, `Order ${order.orderId} is ${order.status}.`);
      })
  );

  server.registerTool(
    "cancel_order",
    {
      title: "Cancel order",
      description: "Cancel one of the customer's orders. Only allowed while the order is still PLACED or ACCEPTED.",
      inputSchema: z.object({ orderId: z.string().min(1) }),
      outputSchema: orderOutput,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false }
    },
    (args) =>
      asUser(async (user) => {
        const order = await cancelOrder(services, user, args.orderId);
        return ok(order, `Order ${order.orderId} is now ${order.status}.`);
      })
  );

  return server;
}
