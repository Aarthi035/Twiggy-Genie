import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { detectAllergensInName } from "../src/guardrails";

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  allergens: string[];
}

const dishes = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../../data/dishes.json", import.meta.url)), "utf8")
) as RawDish[];

interface Gap {
  dishId: string;
  dishName: string;
  restaurantId: string;
  missing: string;
  keyword: string;
  existing: string;
}

/**
 * A gap is a dish whose *name* clearly implies an allergen the data does not
 * declare. These are the dishes the guardrail must block on the name alone.
 */
function findGaps(): Gap[] {
  const gaps: Gap[] = [];
  for (const dish of dishes) {
    for (const hit of detectAllergensInName(dish.name)) {
      if (hit.untracked) {
        gaps.push({
          dishId: dish.id,
          dishName: dish.name,
          restaurantId: dish.restaurant_id,
          missing: `${hit.category} (no token)`,
          keyword: hit.keyword,
          existing: dish.allergens.join("|") || "(none)"
        });
        continue;
      }
      for (const token of hit.tokens) {
        if (!dish.allergens.includes(token)) {
          gaps.push({
            dishId: dish.id,
            dishName: dish.name,
            restaurantId: dish.restaurant_id,
            missing: token,
            keyword: hit.keyword,
            existing: dish.allergens.join("|") || "(none)"
          });
        }
      }
    }
  }
  return gaps;
}

const gaps = findGaps();
const byMissing = new Map<string, Gap[]>();
for (const gap of gaps) {
  const list = byMissing.get(gap.missing) ?? [];
  list.push(gap);
  byMissing.set(gap.missing, list);
}

describe("allergen audit against data/dishes.json", () => {
  it("scans the real dataset", () => {
    expect(dishes.length).toBe(3000);
  });

  it("prints the gap report and finds real gaps", () => {
    const lines: string[] = ["", "Allergen audit (name keyword implies an undeclared allergen)", ""];
    const sorted = [...byMissing.entries()].sort((a, b) => b[1].length - a[1].length);
    for (const [missing, list] of sorted) {
      lines.push(`  ${missing.padEnd(20)} ${String(list.length).padStart(4)} dishes`);
    }
    lines.push("", `  TOTAL ${gaps.length} flagged dishes`, "");
    for (const [missing, list] of sorted) {
      const examples = [...new Set(list.map((g) => g.dishName))].slice(0, 6).join(", ");
      lines.push(`  ${missing}: e.g. ${examples}`);
    }
    console.log(lines.join("\n"));

    expect(gaps.length).toBeGreaterThan(0);
  });

  it("flags the known dataset gaps", () => {
    const bhelPuri = gaps.filter((g) => g.dishName.startsWith("Bhel Puri") && g.missing === "gluten");
    expect(bhelPuri.length).toBeGreaterThan(0);

    const fish = gaps.filter((g) => g.missing.startsWith("fish"));
    expect(fish.length).toBeGreaterThan(0);
    expect(fish.every((g) => g.dishName.toLowerCase().includes("fish"))).toBe(true);
  });

  it("gives every gap a dish id and a keyword", () => {
    expect(gaps.every((g) => g.dishId.startsWith("D") && g.keyword.length > 0)).toBe(true);
  });
});
