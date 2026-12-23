import { describe, expect, it } from "vitest";
import {
  applyCartMutation,
  cartRestaurantId,
  cartSignature,
  cartTotalPaise,
  cartItemCount,
  quantityOf,
  startCartWith,
  type CartLine
} from "../src/cart";

const naan: CartLine = { dishId: "D0001", restaurantId: "R001", unitPricePaise: 34300, quantity: 1 };
const kulfi: CartLine = { dishId: "D0002", restaurantId: "R001", unitPricePaise: 9250, quantity: 2 };

describe("cart totals", () => {
  it("sums lines with no delivery fee", () => {
    expect(cartTotalPaise([naan, kulfi])).toBe(34300 + 9250 * 2);
    expect(cartTotalPaise([])).toBe(0);
  });

  it("counts every item", () => {
    expect(cartItemCount([naan, kulfi])).toBe(3);
  });
});

describe("one restaurant per cart", () => {
  it("refuses an item from a different restaurant and offers to replace", () => {
    const result = applyCartMutation([naan], {
      dishId: "D0999",
      restaurantId: "R002",
      unitPricePaise: 10000,
      mode: "add"
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("CART_DIFFERENT_RESTAURANT");
      expect(result.error.offersReplaceCart).toBe(true);
    }
  });

  it("reports the cart's restaurant", () => {
    expect(cartRestaurantId([])).toBeNull();
    expect(cartRestaurantId([naan])).toBe("R001");
  });
});

describe("cart modes", () => {
  it("adds a new line", () => {
    const result = applyCartMutation([], {
      dishId: "D0001",
      restaurantId: "R001",
      unitPricePaise: 34300,
      mode: "add"
    });
    expect(result.ok && result.lines).toEqual([naan]);
  });

  it("'make it two' is a set to exactly 2", () => {
    const result = applyCartMutation([naan], {
      dishId: "D0001",
      restaurantId: "R001",
      unitPricePaise: 34300,
      mode: "set",
      quantity: 2
    });
    expect(result.ok && quantityOf(result.lines, "D0001")).toBe(2);
  });

  it("adds one more onto the existing quantity", () => {
    const result = applyCartMutation([kulfi], {
      dishId: "D0002",
      restaurantId: "R001",
      unitPricePaise: 9250,
      mode: "add"
    });
    expect(result.ok && quantityOf(result.lines, "D0002")).toBe(3);
  });

  it("set to 0 removes the line", () => {
    const result = applyCartMutation([naan, kulfi], {
      dishId: "D0001",
      restaurantId: "R001",
      unitPricePaise: 34300,
      mode: "set",
      quantity: 0
    });
    expect(result.ok && result.lines.map((l) => l.dishId)).toEqual(["D0002"]);
  });

  it("remove deletes the line", () => {
    const result = applyCartMutation([naan, kulfi], {
      dishId: "D0001",
      restaurantId: "R001",
      unitPricePaise: 34300,
      mode: "remove"
    });
    expect(result.ok && result.lines.map((l) => l.dishId)).toEqual(["D0002"]);
  });

  it("never mutates the input array", () => {
    const lines = [naan];
    applyCartMutation(lines, {
      dishId: "D0002",
      restaurantId: "R001",
      unitPricePaise: 9250,
      mode: "add"
    });
    expect(lines).toEqual([naan]);
  });

  it("rejects a bad quantity", () => {
    const result = applyCartMutation([], {
      dishId: "D0001",
      restaurantId: "R001",
      unitPricePaise: 34300,
      mode: "set",
      quantity: -3
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_QUANTITY");
  });
});

describe("startCartWith", () => {
  it("replaces the cart with a single item", () => {
    expect(startCartWith({ dishId: "D0003", restaurantId: "R005", unitPricePaise: 100 })).toEqual([
      { dishId: "D0003", restaurantId: "R005", unitPricePaise: 100, quantity: 1 }
    ]);
  });
});

describe("cartSignature", () => {
  it("is stable regardless of line order but changes with content", () => {
    const address = { lat: 12.97, lng: 77.59 };
    const a = cartSignature([naan, kulfi], address);
    const b = cartSignature([kulfi, naan], address);
    expect(a).toBe(b);
    const changed = cartSignature([{ ...naan, quantity: 2 }, kulfi], address);
    expect(changed).not.toBe(a);
    const moved = cartSignature([naan, kulfi], { lat: 19.07, lng: 72.87 });
    expect(moved).not.toBe(a);
  });
});
