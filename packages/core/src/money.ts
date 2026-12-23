/**
 * Money is always stored and computed in integer paise so totals never drift
 * through floating point. The dataset prices are in rupees, so we convert once
 * at seed time and never carry floats again.
 */

/** Convert a rupee amount (as found in the dataset) to integer paise. */
export function rupeesToPaise(rupees: number): number {
  if (!Number.isFinite(rupees)) {
    throw new RangeError(`rupeesToPaise: not a finite number: ${rupees}`);
  }
  return Math.round(rupees * 100);
}

/** Convert integer paise back to a rupee number (for display only). */
export function paiseToRupees(paise: number): number {
  if (!Number.isInteger(paise)) {
    throw new RangeError(`paiseToRupees: paise must be an integer: ${paise}`);
  }
  return paise / 100;
}

/** Line total for one cart line: unit price in paise times quantity. */
export function lineTotalPaise(unitPricePaise: number, quantity: number): number {
  if (!Number.isInteger(unitPricePaise) || unitPricePaise < 0) {
    throw new RangeError(`lineTotalPaise: unit price must be a non-negative integer: ${unitPricePaise}`);
  }
  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw new RangeError(`lineTotalPaise: quantity must be a positive integer: ${quantity}`);
  }
  return unitPricePaise * quantity;
}

/** Sum a list of paise amounts. There is no delivery fee. */
export function sumPaise(amounts: readonly number[]): number {
  return amounts.reduce((total, amount) => total + amount, 0);
}

/** Human-readable rupee string, e.g. 34300 -> "₹343.00". */
export function formatPaise(paise: number): string {
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(paise);
  return `${sign}₹${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}
