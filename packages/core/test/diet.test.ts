import { describe, expect, it } from "vitest";
import { canonicalizeAllergens, isDiet, normalizeAllergens } from "../src/diet";

describe("diet", () => {
  it("validates the four diets only", () => {
    expect(isDiet("veg")).toBe(true);
    expect(isDiet("jain")).toBe(true);
    expect(isDiet("eggetarian")).toBe(true);
    expect(isDiet("nonveg")).toBe(true);
    expect(isDiet("vegan")).toBe(false);
  });
});

describe("allergen normalisation", () => {
  it("maps 'nuts' to BOTH tree_nut and peanut", () => {
    const result = normalizeAllergens(["nuts"]);
    expect(result.known).toEqual(expect.arrayContaining(["tree_nut", "peanut"]));
    expect(result.unknown).toEqual([]);
  });

  it("maps common synonyms", () => {
    expect(normalizeAllergens(["groundnut"]).known).toEqual(["peanut"]);
    expect(normalizeAllergens(["milk"]).known).toEqual(["dairy"]);
    expect(normalizeAllergens(["wheat"]).known).toEqual(["gluten"]);
    expect(normalizeAllergens(["crustacean"]).known).toEqual(["shellfish"]);
  });

  it("keeps untracked words (fish, sesame) as unknown rather than guessing", () => {
    const result = normalizeAllergens(["fish", "sesame"]);
    expect(result.known).toEqual([]);
    expect(result.unknown).toEqual(["fish", "sesame"]);
  });

  it("canonicalize keeps both known tokens and unknown words", () => {
    expect(canonicalizeAllergens(["nuts", "fish"])).toEqual(
      expect.arrayContaining(["tree_nut", "peanut", "fish"])
    );
  });

  it("ignores blank entries and de-duplicates", () => {
    expect(normalizeAllergens([" ", "peanut", "PEANUT"]).known).toEqual(["peanut"]);
  });
});
