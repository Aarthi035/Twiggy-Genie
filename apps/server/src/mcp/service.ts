/**
 * The commerce + guardrail service the MCP tools call.
 *
 * This file holds no protocol code: it is plain async functions over the
 * database and `packages/core`. Every rule (allergens, diet, open hours, ETA,
 * money, cart, lifecycle) comes from core, so the REST routes, the MCP tools and
 * the web agent cannot disagree.
 */
import {
  applyCartMutation,
  cartEtaMinutes,
  cartItemCount,
  cartRestaurantId,
  cartSignature,
  cartTotalPaise,
  deriveStatus,
  evaluateDish,
  evaluateSpend,
  formatPaise,
  haversineKm,
  isRestaurantOpenAt,
  lineTotalPaise,
  mergeRestrictions,
  paiseToRupees,
  sanitizeName,
  travelMinutes,
  type CartLine,
  type DishVerdict,
  type Restrictions,
  type Violation
} from "@twiggy/core";
import { and, asc, desc, eq, gt, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { createHash, randomUUID } from "node:crypto";
import type { AppConfig } from "../config";
import type { Clock } from "../clock";
import type { Database } from "../db/client";
import {
  addresses,
  cartItems,
  carts,
  confirmationIds,
  dishes,
  orderItems,
  orders,
  profiles,
  restaurants
} from "../db/schema";
import { ToolError } from "./errors";

/** A drizzle handle: the root database or a transaction inside it. */
export type Db = Database;

/** How long a confirmation id stays valid. */
const CONFIRMATION_TTL_MS = 5 * 60 * 1000;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type RestaurantRow = typeof restaurants.$inferSelect;
type DishRow = typeof dishes.$inferSelect;

/* ------------------------------------------------------------------ */
/* User context                                                        */
/* ------------------------------------------------------------------ */

export interface UserContext {
  userId: string;
  diet: string;
  allergens: string[];
  budgetPaise: number | null;
  address: { line1: string; city: string; lat: number; lng: number };
}

/** Load the profile + default address the tools are allowed to see. */
export async function loadUserContext(db: Db, userId: string): Promise<UserContext> {
  const profileRows = await db
    .select({
      diet: profiles.diet,
      allergens: profiles.allergens,
      budgetPaise: profiles.defaultBudgetPaise
    })
    .from(profiles)
    .where(eq(profiles.userId, userId))
    .limit(1);

  const profile = profileRows[0];
  if (!profile) {
    throw new ToolError("INTERNAL_ERROR", "Your profile could not be loaded. Please try again.");
  }

  const addressRows = await db
    .select()
    .from(addresses)
    .where(eq(addresses.userId, userId))
    .orderBy(desc(addresses.isDefault), asc(addresses.createdAt))
    .limit(1);

  const address = addressRows[0];
  if (!address) {
    throw new ToolError(
      "INTERNAL_ERROR",
      "You have no delivery address saved. Add one in your profile before ordering."
    );
  }

  return {
    userId,
    diet: profile.diet,
    allergens: profile.allergens,
    budgetPaise: profile.budgetPaise,
    address: { line1: address.line1, city: address.city, lat: address.lat, lng: address.lng }
  };
}

/**
 * Merge the profile with anything the request states. A request can only ever
 * make the restrictions stricter, never looser (that lives in core).
 */
export function effectiveRestrictions(
  user: UserContext,
  request: { diet?: string; allergens?: string[] } | undefined
): Restrictions {
  const profile: Restrictions = { diet: user.diet, allergens: user.allergens };
  if (!request || (request.diet === undefined && (request.allergens ?? []).length === 0)) {
    return profile;
  }
  return mergeRestrictions(profile, {
    diet: request.diet ?? user.diet,
    allergens: request.allergens ?? []
  });
}

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

function dishSafety(dish: DishRow) {
  return {
    name: dish.name,
    vegType: dish.vegType,
    jainFriendly: dish.jainFriendly,
    allergens: dish.allergens
  };
}

function travelFromAddress(user: UserContext, restaurant: { lat: number; lng: number }, speedKmph: number): number {
  const distanceKm = haversineKm(
    { lat: user.address.lat, lng: user.address.lng },
    { lat: restaurant.lat, lng: restaurant.lng }
  );
  return travelMinutes(distanceKm, speedKmph);
}

/** Turn the first violation into a stable, actionable refusal. */
function safetyError(dish: DishRow, violations: readonly Violation[]): ToolError {
  const first = violations[0];
  if (!first) return new ToolError("INTERNAL_ERROR", "Unknown safety failure.");
  return new ToolError(
    first.code,
    `"${sanitizeName(dish.name)}" cannot be ordered: ${first.message}`,
    "Choose a different dish. Call get_menu to see only the dishes that are safe for you.",
    { dishName: sanitizeName(dish.name), violations: violations.map((v) => ({ code: v.code, detail: v.detail })) }
  );
}

function hashCart(lines: readonly CartLine[], address: unknown): string {
  return createHash("sha256").update(cartSignature(lines, address)).digest("hex");
}

function requireUuid(value: string, label: string): string {
  if (!UUID_PATTERN.test(value)) {
    throw new ToolError("INVALID_INPUT", `"${value}" is not a valid ${label}.`, `Pass the id exactly as it was returned.`);
  }
  return value;
}

/* ------------------------------------------------------------------ */
/* search_restaurants                                                  */
/* ------------------------------------------------------------------ */

export interface SearchInput {
  city?: string;
  cuisine?: string;
  query?: string;
  veg?: boolean;
  maxSpiceLevel?: number;
  maxPricePaise?: number;
  minRating?: number;
  maxEtaMinutes?: number;
  limit?: number;
  diet?: string;
  allergens?: string[];
}

export interface RestaurantHit {
  id: string;
  name: string;
  cuisine: string;
  city: string;
  rating: number;
  priceBand: number;
  distanceKm: number;
  etaMinutes: number;
  isOpenNow: boolean;
  safeDishCount: number;
}

export interface SearchResult {
  count: number;
  restaurants: RestaurantHit[];
}

/** Escape the `%`/`_` wildcards so a text query cannot change the LIKE pattern. */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

export async function searchRestaurants(
  deps: { db: Db; clock: Clock; config: AppConfig },
  user: UserContext,
  input: SearchInput
): Promise<SearchResult> {
  const { db, clock, config } = deps;
  const restrictions = effectiveRestrictions(user, input);
  const now = clock.now();

  const city = input.city ?? user.address.city;
  const conditions = [eq(restaurants.city, city)];
  if (input.cuisine) conditions.push(ilike(restaurants.cuisine, `%${escapeLike(input.cuisine)}%`));
  if (input.minRating !== undefined) conditions.push(sql`${restaurants.rating} >= ${input.minRating}`);
  if (input.query) {
    const like = `%${escapeLike(input.query)}%`;
    const text = or(ilike(restaurants.name, like), ilike(restaurants.cuisine, like));
    if (text) conditions.push(text);
  }

  const candidates = await db
    .select()
    .from(restaurants)
    .where(and(...conditions))
    .orderBy(desc(restaurants.rating))
    .limit(200);

  if (candidates.length === 0) return { count: 0, restaurants: [] };

  const ids = candidates.map((r) => r.id);
  const dishRows = await db.select().from(dishes).where(inArray(dishes.restaurantId, ids));

  const dishesByRestaurant = new Map<string, DishRow[]>();
  for (const dish of dishRows) {
    const list = dishesByRestaurant.get(dish.restaurantId);
    if (list) list.push(dish);
    else dishesByRestaurant.set(dish.restaurantId, [dish]);
  }

  const hits: RestaurantHit[] = [];
  for (const restaurant of candidates) {
    const restaurantDishes = dishesByRestaurant.get(restaurant.id) ?? [];

    const safeMatching = restaurantDishes.filter((dish) => {
      if (input.veg === true && dish.vegType !== "veg") return false;
      if (input.maxSpiceLevel !== undefined && dish.spiceLevel > input.maxSpiceLevel) return false;
      if (input.maxPricePaise !== undefined && dish.pricePaise > input.maxPricePaise) return false;
      return evaluateDish(dishSafety(dish), restrictions, { cuisine: restaurant.cuisine }).safe;
    });

    if (safeMatching.length === 0) continue;

    const distanceKm = haversineKm(
      { lat: user.address.lat, lng: user.address.lng },
      { lat: restaurant.lat, lng: restaurant.lng }
    );
    const fastestPrep = Math.min(...safeMatching.map((d) => d.prepMinutes));
    const eta = cartEtaMinutes([fastestPrep], distanceKm, config.deliverySpeedKmph);

    if (input.maxEtaMinutes !== undefined && eta > input.maxEtaMinutes) continue;

    hits.push({
      id: restaurant.id,
      name: sanitizeName(restaurant.name),
      cuisine: restaurant.cuisine,
      city: restaurant.city,
      rating: restaurant.rating,
      priceBand: restaurant.priceBand,
      distanceKm: Math.round(distanceKm * 10) / 10,
      etaMinutes: eta,
      isOpenNow: isRestaurantOpenAt(restaurant, now, config.timezone),
      safeDishCount: safeMatching.length
    });
  }

  hits.sort((a, b) => b.rating - a.rating || a.etaMinutes - b.etaMinutes);
  const limit = Math.min(Math.max(input.limit ?? 10, 1), 25);
  const page = hits.slice(0, limit);
  return { count: page.length, restaurants: page };
}

/* ------------------------------------------------------------------ */
/* get_menu                                                            */
/* ------------------------------------------------------------------ */

export interface MenuInput {
  restaurantId: string;
  veg?: boolean;
  maxSpiceLevel?: number;
  maxPricePaise?: number;
  includeBlocked?: boolean;
  diet?: string;
  allergens?: string[];
}

export interface MenuDish {
  id: string;
  name: string;
  vegType: string;
  jainFriendly: boolean;
  spiceLevel: number;
  pricePaise: number;
  priceRupees: number;
  prepMinutes: number;
  rating: number;
  allergens: string[];
}

export interface MenuResult {
  restaurantId: string;
  restaurantName: string;
  city: string;
  cuisine: string;
  isOpenNow: boolean;
  dishes: MenuDish[];
  blockedCount: number;
  blocked: Array<{ id: string; name: string; codes: string[] }>;
}

function toMenuDish(dish: DishRow): MenuDish {
  return {
    id: dish.id,
    name: sanitizeName(dish.name),
    vegType: dish.vegType,
    jainFriendly: dish.jainFriendly,
    spiceLevel: dish.spiceLevel,
    pricePaise: dish.pricePaise,
    priceRupees: paiseToRupees(dish.pricePaise),
    prepMinutes: dish.prepMinutes,
    rating: dish.rating,
    allergens: dish.allergens
  };
}

export async function getMenu(
  deps: { db: Db; clock: Clock; config: AppConfig },
  user: UserContext,
  input: MenuInput
): Promise<MenuResult> {
  const { db, clock, config } = deps;
  const restrictions = effectiveRestrictions(user, input);

  const restaurantRows = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, input.restaurantId))
    .limit(1);
  const restaurant = restaurantRows[0];
  if (!restaurant) {
    throw new ToolError("RESTAURANT_NOT_FOUND", `No restaurant with id "${input.restaurantId}".`, "Search again with search_restaurants.");
  }

  const dishRows = await db
    .select()
    .from(dishes)
    .where(eq(dishes.restaurantId, restaurant.id))
    .orderBy(asc(dishes.pricePaise));

  const safe: MenuDish[] = [];
  const blocked: Array<{ id: string; name: string; codes: string[] }> = [];

  for (const dish of dishRows) {
    const verdict: DishVerdict = evaluateDish(dishSafety(dish), restrictions, {
      cuisine: restaurant.cuisine
    });
    if (!verdict.safe) {
      blocked.push({
        id: dish.id,
        name: sanitizeName(dish.name),
        codes: verdict.violations.map((v) => v.code)
      });
      continue;
    }
    if (input.veg === true && dish.vegType !== "veg") continue;
    if (input.maxSpiceLevel !== undefined && dish.spiceLevel > input.maxSpiceLevel) continue;
    if (input.maxPricePaise !== undefined && dish.pricePaise > input.maxPricePaise) continue;
    safe.push(toMenuDish(dish));
  }

  return {
    restaurantId: restaurant.id,
    restaurantName: sanitizeName(restaurant.name),
    city: restaurant.city,
    cuisine: restaurant.cuisine,
    isOpenNow: isRestaurantOpenAt(restaurant, clock.now(), config.timezone),
    dishes: safe,
    blockedCount: blocked.length,
    blocked: input.includeBlocked === true ? blocked : []
  };
}

/* ------------------------------------------------------------------ */
/* Cart                                                                */
/* ------------------------------------------------------------------ */

export interface CartState {
  cartId: string | null;
  restaurantId: string | null;
  lines: CartLine[];
}

export async function getCart(db: Db, userId: string): Promise<CartState> {
  const cartRows = await db.select().from(carts).where(eq(carts.userId, userId)).limit(1);
  const cart = cartRows[0];
  if (!cart) return { cartId: null, restaurantId: null, lines: [] };

  const itemRows = await db.select().from(cartItems).where(eq(cartItems.cartId, cart.id));
  const lines: CartLine[] = itemRows.map((item) => ({
    dishId: item.dishId,
    restaurantId: cart.restaurantId ?? "",
    unitPricePaise: item.unitPricePaise,
    quantity: item.quantity
  }));
  return { cartId: cart.id, restaurantId: cart.restaurantId, lines };
}

async function persistCart(
  db: Db,
  userId: string,
  lines: readonly CartLine[],
  now: Date
): Promise<string> {
  const restaurantId = cartRestaurantId(lines);
  return db.transaction(async (tx) => {
    const cartRows = await tx
      .insert(carts)
      .values({ userId, restaurantId, updatedAt: now })
      .onConflictDoUpdate({
        target: carts.userId,
        set: { restaurantId, updatedAt: now }
      })
      .returning({ id: carts.id });

    const cartId = cartRows[0]?.id;
    if (!cartId) throw new ToolError("INTERNAL_ERROR", "Could not save your cart.");

    await tx.delete(cartItems).where(eq(cartItems.cartId, cartId));
    if (lines.length > 0) {
      await tx.insert(cartItems).values(
        lines.map((line) => ({
          cartId,
          dishId: line.dishId,
          quantity: line.quantity,
          unitPricePaise: line.unitPricePaise
        }))
      );
    }
    return cartId;
  });
}

export interface CartLineView {
  dishId: string;
  name: string;
  quantity: number;
  unitPricePaise: number;
  lineTotalPaise: number;
}

export interface CartView {
  empty: boolean;
  cartId: string | null;
  restaurantId: string | null;
  restaurantName: string | null;
  lines: CartLineView[];
  itemCount: number;
  totalPaise: number;
  totalRupees: number;
  etaMinutes: number | null;
  address: { line1: string; city: string };
}

/** Load a cart as the customer should see it (names sanitised, totals in paise). */
export async function viewCart(
  deps: { db: Db; clock: Clock; config: AppConfig },
  user: UserContext
): Promise<CartView> {
  const { db } = deps;
  const cart = await getCart(db, user.userId);

  if (cart.lines.length === 0) {
    return {
      empty: true,
      cartId: cart.cartId,
      restaurantId: null,
      restaurantName: null,
      lines: [],
      itemCount: 0,
      totalPaise: 0,
      totalRupees: 0,
      etaMinutes: null,
      address: { line1: user.address.line1, city: user.address.city }
    };
  }

  const dishRows = await db
    .select()
    .from(dishes)
    .where(inArray(dishes.id, cart.lines.map((line) => line.dishId)));
  const byId = new Map(dishRows.map((dish) => [dish.id, dish]));

  const lines: CartLineView[] = cart.lines.map((line) => {
    const dish = byId.get(line.dishId);
    return {
      dishId: line.dishId,
      name: sanitizeName(dish?.name ?? line.dishId),
      quantity: line.quantity,
      unitPricePaise: line.unitPricePaise,
      lineTotalPaise: lineTotalPaise(line.unitPricePaise, line.quantity)
    };
  });

  const restaurantRows = cart.restaurantId
    ? await db.select().from(restaurants).where(eq(restaurants.id, cart.restaurantId)).limit(1)
    : [];
  const restaurant = restaurantRows[0];

  const eta = restaurant
    ? cartEtaMinutes(
        cart.lines.map((line) => byId.get(line.dishId)?.prepMinutes ?? 0),
        haversineKm(
          { lat: user.address.lat, lng: user.address.lng },
          { lat: restaurant.lat, lng: restaurant.lng }
        ),
        deps.config.deliverySpeedKmph
      )
    : null;

  const total = cartTotalPaise(cart.lines);
  return {
    empty: false,
    cartId: cart.cartId,
    restaurantId: cart.restaurantId,
    restaurantName: restaurant ? sanitizeName(restaurant.name) : null,
    lines,
    itemCount: cartItemCount(cart.lines),
    totalPaise: total,
    totalRupees: paiseToRupees(total),
    etaMinutes: eta,
    address: { line1: user.address.line1, city: user.address.city }
  };
}

export interface AddToCartInput {
  dishId: string;
  mode: "add" | "set" | "remove";
  quantity?: number;
  diet?: string;
  allergens?: string[];
}

export async function addToCart(
  deps: { db: Db; clock: Clock; config: AppConfig },
  user: UserContext,
  input: AddToCartInput
): Promise<CartView> {
  const { db, clock, config } = deps;
  const restrictions = effectiveRestrictions(user, input);

  const dishRows = await db.select().from(dishes).where(eq(dishes.id, input.dishId)).limit(1);
  const dish = dishRows[0];
  if (!dish) {
    throw new ToolError("DISH_NOT_FOUND", `No dish with id "${input.dishId}".`, "Use get_menu to pick a dish id.");
  }

  const restaurantRows = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, dish.restaurantId))
    .limit(1);
  const restaurant = restaurantRows[0];
  if (!restaurant) {
    throw new ToolError("RESTAURANT_NOT_FOUND", "That dish's restaurant is unavailable.", "Choose another restaurant.");
  }

  if (!isRestaurantOpenAt(restaurant, clock.now(), config.timezone)) {
    throw new ToolError(
      "RESTAURANT_CLOSED",
      `${sanitizeName(restaurant.name)} is closed right now, so it cannot accept items.`,
      "Search for another restaurant that is open now."
    );
  }

  const verdict = evaluateDish(dishSafety(dish), restrictions, { cuisine: restaurant.cuisine });
  if (!verdict.safe) throw safetyError(dish, verdict.violations);

  const cart = await getCart(db, user.userId);
  const result = applyCartMutation(cart.lines, {
    dishId: dish.id,
    restaurantId: dish.restaurantId,
    unitPricePaise: dish.pricePaise,
    mode: input.mode,
    quantity: input.quantity ?? 1
  });

  if (!result.ok) {
    if (result.error.code === "CART_DIFFERENT_RESTAURANT") {
      throw new ToolError(
        "CART_DIFFERENT_RESTAURANT",
        result.error.message,
        "Empty the cart first (view_cart, then remove every line), or confirm you want to replace it."
      );
    }
    throw new ToolError("INVALID_QUANTITY", result.error.message, "Send a whole number quantity.");
  }

  await persistCart(db, user.userId, result.lines, clock.now());
  return viewCart(deps, user);
}

/* ------------------------------------------------------------------ */
/* preview_order                                                       */
/* ------------------------------------------------------------------ */

export interface OrderLineView {
  dishId: string;
  name: string;
  quantity: number;
  unitPricePaise: number;
  lineTotalPaise: number;
}

export interface PreviewResult {
  confirmationId: string;
  expiresAt: string;
  restaurantId: string;
  restaurantName: string;
  lines: OrderLineView[];
  itemCount: number;
  totalPaise: number;
  totalRupees: number;
  budgetPaise: number | null;
  overBudget: boolean;
  requiresExtraConfirmation: boolean;
  exceedsRequestLimit: boolean;
  acknowledgementsRequired: string[];
  etaMinutes: number;
  address: { line1: string; city: string };
  summary: string;
}

export interface PreviewInput {
  diet?: string;
  allergens?: string[];
  budgetPaise?: number;
}

/** Re-check every dish in the cart against the merged restrictions. */
async function assertCartSafe(
  db: Db,
  restaurant: RestaurantRow,
  lines: readonly CartLine[],
  restrictions: Restrictions
): Promise<void> {
  const dishRows = await db
    .select()
    .from(dishes)
    .where(inArray(dishes.id, lines.map((line) => line.dishId)));
  const byId = new Map(dishRows.map((dish) => [dish.id, dish]));

  for (const line of lines) {
    const dish = byId.get(line.dishId);
    if (!dish) {
      throw new ToolError("DISH_NOT_FOUND", `A dish in your cart (${line.dishId}) no longer exists.`, "Empty the cart and start again.");
    }
    const verdict = evaluateDish(dishSafety(dish), restrictions, { cuisine: restaurant.cuisine });
    if (!verdict.safe) throw safetyError(dish, verdict.violations);
  }
}

async function loadRestaurant(db: Db, id: string): Promise<RestaurantRow> {
  const rows = await db.select().from(restaurants).where(eq(restaurants.id, id)).limit(1);
  const restaurant = rows[0];
  if (!restaurant) {
    throw new ToolError("RESTAURANT_NOT_FOUND", "That restaurant is unavailable.", "Search again.");
  }
  return restaurant;
}

async function buildOrderLines(db: Db, lines: readonly CartLine[]): Promise<OrderLineView[]> {
  const dishRows = await db
    .select()
    .from(dishes)
    .where(inArray(dishes.id, lines.map((line) => line.dishId)));
  const byId = new Map(dishRows.map((dish) => [dish.id, dish]));
  return lines.map((line) => ({
    dishId: line.dishId,
    name: sanitizeName(byId.get(line.dishId)?.name ?? line.dishId),
    quantity: line.quantity,
    unitPricePaise: line.unitPricePaise,
    lineTotalPaise: lineTotalPaise(line.unitPricePaise, line.quantity)
  }));
}

export async function previewOrder(
  deps: { db: Db; clock: Clock; config: AppConfig },
  user: UserContext,
  input: PreviewInput
): Promise<PreviewResult> {
  const { db, clock, config } = deps;
  const restrictions = effectiveRestrictions(user, input);
  const now = clock.now();

  const cart = await getCart(db, user.userId);
  if (cart.lines.length === 0) {
    throw new ToolError("CART_EMPTY", "Your cart is empty, so there is nothing to preview.", "Add a dish with add_to_cart first.");
  }
  if (!cart.restaurantId) {
    throw new ToolError("CART_EMPTY", "Your cart has no restaurant.", "Empty the cart and add an item again.");
  }

  const restaurant = await loadRestaurant(db, cart.restaurantId);
  if (!isRestaurantOpenAt(restaurant, now, config.timezone)) {
    throw new ToolError(
      "RESTAURANT_CLOSED",
      `${sanitizeName(restaurant.name)} is closed right now, so it cannot accept orders.`,
      "Order from a restaurant that is open now."
    );
  }

  await assertCartSafe(db, restaurant, cart.lines, restrictions);

  const totalPaise = cartTotalPaise(cart.lines);
  const spend = evaluateSpend(totalPaise, user.budgetPaise, input.budgetPaise ?? null);

  const addressSnapshot = { line1: user.address.line1, city: user.address.city, lat: user.address.lat, lng: user.address.lng };
  const cartHash = hashCart(cart.lines, addressSnapshot);
  const expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_MS);
  const confirmationId = randomUUID();

  await db.insert(confirmationIds).values({
    id: confirmationId,
    userId: user.userId,
    cartHash,
    totalPaise,
    // Persist the request-stated limit so place_order can enforce it later.
    requestLimitPaise: input.budgetPaise ?? null,
    expiresAt
  });

  const lines = await buildOrderLines(db, cart.lines);
  const acknowledgementsRequired: string[] = [];
  if (spend.overBudget) acknowledgementsRequired.push("over_budget");
  if (spend.requiresExtraConfirmation) acknowledgementsRequired.push("high_value");

  const eta = cartEtaMinutes(
    await prepMinutesFor(db, cart.lines.map((line) => line.dishId)),
    haversineKm(
      { lat: user.address.lat, lng: user.address.lng },
      { lat: restaurant.lat, lng: restaurant.lng }
    ),
    config.deliverySpeedKmph
  );

  const summary = `${lines.length} item(s) from ${sanitizeName(restaurant.name)}, total ${formatPaise(totalPaise)}, ETA ${eta} min.`;

  return {
    confirmationId,
    expiresAt: expiresAt.toISOString(),
    restaurantId: restaurant.id,
    restaurantName: sanitizeName(restaurant.name),
    lines,
    itemCount: cartItemCount(cart.lines),
    totalPaise,
    totalRupees: paiseToRupees(totalPaise),
    budgetPaise: user.budgetPaise,
    overBudget: spend.overBudget,
    requiresExtraConfirmation: spend.requiresExtraConfirmation,
    exceedsRequestLimit: spend.exceedsRequestLimit,
    acknowledgementsRequired,
    etaMinutes: eta,
    address: { line1: user.address.line1, city: user.address.city },
    summary
  };
}

async function prepMinutesFor(db: Db, dishIds: readonly string[]): Promise<number[]> {
  if (dishIds.length === 0) return [];
  const rows = await db
    .select({ prepMinutes: dishes.prepMinutes })
    .from(dishes)
    .where(inArray(dishes.id, [...dishIds]));
  return rows.map((row) => row.prepMinutes);
}

/* ------------------------------------------------------------------ */
/* place_order                                                         */
/* ------------------------------------------------------------------ */

export interface PlaceOrderInput {
  confirmationId: string;
  acknowledgeOverBudget?: boolean;
  acknowledgeHighValue?: boolean;
  diet?: string;
  allergens?: string[];
}

export interface OrderView {
  orderId: string;
  status: string;
  isCancelled: boolean;
  totalPaise: number;
  totalRupees: number;
  placedAt: string;
  etaMinutes: number | null;
  restaurantId: string;
  restaurantName: string;
  lines: OrderLineView[];
  address: { line1: string; city: string };
}

export async function placeOrder(
  deps: { db: Db; clock: Clock; config: AppConfig },
  user: UserContext,
  input: PlaceOrderInput
): Promise<OrderView> {
  const { db, clock, config } = deps;
  const restrictions = effectiveRestrictions(user, input);
  const confirmationId = requireUuid(input.confirmationId, "confirmation id");

  const orderId = await db.transaction(async (tx) => {
    const now = clock.now();

    // Consume the confirmation id with one conditional update. Two concurrent
    // calls race here and exactly one wins: the loser's UPDATE matches no row.
    const consumed = await tx
      .update(confirmationIds)
      .set({ usedAt: now })
      .where(
        and(
          eq(confirmationIds.id, confirmationId),
          eq(confirmationIds.userId, user.userId),
          isNull(confirmationIds.usedAt),
          gt(confirmationIds.expiresAt, now)
        )
      )
      .returning();

    const record = consumed[0];
    if (!record) {
      // Scoped lookup: another user's id looks exactly like a missing one.
      const rows = await tx
        .select()
        .from(confirmationIds)
        .where(and(eq(confirmationIds.id, confirmationId), eq(confirmationIds.userId, user.userId)))
        .limit(1);
      const existing = rows[0];
      if (!existing) {
        throw new ToolError(
          "CONFIRMATION_NOT_FOUND",
          "That confirmation id is not valid for your account.",
          "Call preview_order again to get a fresh confirmation id."
        );
      }
      if (existing.usedAt) {
        throw new ToolError(
          "CONFIRMATION_ALREADY_USED",
          "That confirmation id has already been used.",
          "Call preview_order again if you want to order again."
        );
      }
      throw new ToolError(
        "CONFIRMATION_EXPIRED",
        "That confirmation id has expired (they last 5 minutes).",
        "Call preview_order again to get a fresh confirmation id."
      );
    }

    const cart = await getCart(tx, user.userId);
    if (cart.lines.length === 0) {
      throw new ToolError("CART_EMPTY", "Your cart is empty.", "Add items, then preview again.");
    }
    if (!cart.restaurantId) {
      throw new ToolError("CART_EMPTY", "Your cart has no restaurant.", "Empty the cart and add an item again.");
    }

    const restaurant = await loadRestaurant(tx, cart.restaurantId);

    const addressSnapshot = {
      line1: user.address.line1,
      city: user.address.city,
      lat: user.address.lat,
      lng: user.address.lng
    };
    const currentHash = hashCart(cart.lines, addressSnapshot);
    if (currentHash !== record.cartHash) {
      throw new ToolError(
        "CART_CHANGED",
        "Your cart changed after the preview, so this confirmation id no longer matches.",
        "Call preview_order again to confirm the new cart."
      );
    }

    if (!isRestaurantOpenAt(restaurant, now, config.timezone)) {
      throw new ToolError(
        "RESTAURANT_CLOSED",
        `${sanitizeName(restaurant.name)} is closed right now.`,
        "Order from a restaurant that is open now."
      );
    }

    await assertCartSafe(tx, restaurant, cart.lines, restrictions);

    const totalPaise = cartTotalPaise(cart.lines);
    const spend = evaluateSpend(totalPaise, user.budgetPaise, record.requestLimitPaise ?? null);
    // A limit stated in the request is a hard ceiling. It is never bypassable by
    // an acknowledgement: refuse outright and let the agent offer a cheaper dish.
    if (spend.exceedsRequestLimit) {
      throw new ToolError(
        "REQUEST_LIMIT_EXCEEDED",
        `This order is ${formatPaise(totalPaise)}, above the ${formatPaise(record.requestLimitPaise ?? 0)} limit you asked for.`,
        "Offer a cheaper dish that fits the limit, then preview and confirm again.",
        { totalPaise, requestLimitPaise: record.requestLimitPaise }
      );
    }
    if (spend.overBudget && input.acknowledgeOverBudget !== true) {
      throw new ToolError(
        "OVER_BUDGET",
        `This order is ${formatPaise(totalPaise)}, above your ${formatPaise(user.budgetPaise ?? 0)} budget.`,
        "Ask the customer to confirm, then call place_order again with acknowledge_over_budget: true."
      );
    }
    if (spend.requiresExtraConfirmation && input.acknowledgeHighValue !== true) {
      throw new ToolError(
        "HIGH_VALUE_CONFIRMATION_REQUIRED",
        `This order is ${formatPaise(totalPaise)}, above the ₹2,000 limit.`,
        "Ask the customer for a second confirmation, then call place_order again with acknowledge_high_value: true."
      );
    }

    const lines = await buildOrderLines(tx, cart.lines);

    const orderRows = await tx
      .insert(orders)
      .values({
        userId: user.userId,
        restaurantId: restaurant.id,
        status: "PLACED",
        totalPaise,
        addressSnapshot,
        placedAt: now
      })
      .returning({ id: orders.id });

    const id = orderRows[0]?.id;
    if (!id) throw new ToolError("INTERNAL_ERROR", "Could not create your order.");

    await tx.insert(orderItems).values(
      lines.map((line) => ({
        orderId: id,
        dishId: line.dishId,
        nameSnapshot: line.name,
        quantity: line.quantity,
        unitPricePaise: line.unitPricePaise
      }))
    );

    // Empty the cart so it cannot be ordered twice.
    await tx.delete(cartItems).where(eq(cartItems.cartId, cart.cartId!));
    await tx.update(carts).set({ restaurantId: null, updatedAt: now }).where(eq(carts.id, cart.cartId!));

    return id;
  });

  return loadOrderView(db, user, orderId, config);
}

/* ------------------------------------------------------------------ */
/* track_order / cancel_order                                          */
/* ------------------------------------------------------------------ */

async function loadOrderRow(db: Db, userId: string, orderId: string) {
  const rows = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
    .limit(1);
  return rows[0] ?? null;
}

async function loadOrderView(
  db: Db,
  user: UserContext,
  orderId: string,
  config?: AppConfig
): Promise<OrderView> {
  const row = await loadOrderRow(db, user.userId, orderId);
  if (!row) {
    throw new ToolError("ORDER_NOT_FOUND", "No order with that id in your account.", "Check the order id, or place a new order.");
  }

  const itemRows = await db.select().from(orderItems).where(eq(orderItems.orderId, row.id));
  const restaurantRows = await db.select().from(restaurants).where(eq(restaurants.id, row.restaurantId)).limit(1);
  const restaurant = restaurantRows[0];

  const now = new Date();
  const status = row.cancelledAt ? "CANCELLED" : deriveStatus(row, now);
  const address = row.addressSnapshot as { line1?: string; city?: string; lat?: number; lng?: number };

  let eta: number | null = null;
  if (restaurant) {
    const speed = config?.deliverySpeedKmph ?? 20;
    const prepList = await prepMinutesFor(db, itemRows.map((item) => item.dishId));
    eta = cartEtaMinutes(
      prepList,
      haversineKm(
        { lat: Number(address.lat ?? user.address.lat), lng: Number(address.lng ?? user.address.lng) },
        { lat: restaurant.lat, lng: restaurant.lng }
      ),
      speed
    );
  }

  return {
    orderId: row.id,
    status,
    isCancelled: row.cancelledAt !== null,
    totalPaise: row.totalPaise,
    totalRupees: paiseToRupees(row.totalPaise),
    placedAt: row.placedAt.toISOString(),
    etaMinutes: eta,
    restaurantId: row.restaurantId,
    restaurantName: restaurant ? sanitizeName(restaurant.name) : row.restaurantId,
    lines: itemRows.map((item) => ({
      dishId: item.dishId,
      name: sanitizeName(item.nameSnapshot),
      quantity: item.quantity,
      unitPricePaise: item.unitPricePaise,
      lineTotalPaise: lineTotalPaise(item.unitPricePaise, item.quantity)
    })),
    address: { line1: address.line1 ?? "", city: address.city ?? "" }
  };
}

export async function trackOrder(
  deps: { db: Db; clock: Clock; config: AppConfig },
  user: UserContext,
  orderId: string
): Promise<OrderView> {
  const id = requireUuid(orderId, "order id");
  return loadOrderView(deps.db, user, id, deps.config);
}

export async function cancelOrder(
  deps: { db: Db; clock: Clock; config: AppConfig },
  user: UserContext,
  orderId: string
): Promise<OrderView> {
  const { db, clock, config } = deps;
  const id = requireUuid(orderId, "order id");

  const row = await loadOrderRow(db, user.userId, id);
  if (!row) {
    throw new ToolError("ORDER_NOT_FOUND", "No order with that id in your account.", "Check the order id.");
  }

  const now = clock.now();
  if (row.cancelledAt) {
    throw new ToolError("ORDER_NOT_CANCELLABLE", "This order is already cancelled.", "Nothing more to do.");
  }
  const status = deriveStatus(row, now);
  if (status !== "PLACED" && status !== "ACCEPTED") {
    throw new ToolError(
      "ORDER_NOT_CANCELLABLE",
      `This order is already ${status.toLowerCase().replace(/_/g, " ")}, so it cannot be cancelled.`,
      "Nothing more to do for this order."
    );
  }

  await db.update(orders).set({ cancelledAt: now }).where(eq(orders.id, id));
  return loadOrderView(db, user, id, config);
}
