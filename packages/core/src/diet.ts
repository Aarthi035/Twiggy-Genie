/**
 * Diet and allergen vocabulary, plus normalisation of free-text allergen words
 * into the canonical tokens the dish data actually uses.
 */

export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

export function isDiet(value: string): value is Diet {
  return (DIETS as readonly string[]).includes(value);
}

/** The only 7 allergen tokens present in the dish data. */
export const KNOWN_ALLERGEN_TOKENS = [
  "dairy",
  "egg",
  "gluten",
  "peanut",
  "shellfish",
  "soy",
  "tree_nut"
] as const;
export type KnownAllergen = (typeof KNOWN_ALLERGEN_TOKENS)[number];

/**
 * Words a user might type, mapped to the canonical token(s) they mean.
 * "nuts" deliberately maps to BOTH tree_nut and peanut so either is blocked.
 */
const ALLERGEN_SYNONYMS: Record<string, readonly KnownAllergen[]> = {
  dairy: ["dairy"],
  milk: ["dairy"],
  lactose: ["dairy"],
  cream: ["dairy"],
  butter: ["dairy"],
  ghee: ["dairy"],
  curd: ["dairy"],
  malai: ["dairy"],
  kheer: ["dairy"],
  lassi: ["dairy"],
  kulfi: ["dairy"],
  cheese: ["dairy"],
  paneer: ["dairy"],
  egg: ["egg"],
  eggs: ["egg"],
  gluten: ["gluten"],
  wheat: ["gluten"],
  peanut: ["peanut"],
  peanuts: ["peanut"],
  groundnut: ["peanut"],
  groundnuts: ["peanut"],
  shellfish: ["shellfish"],
  crustacean: ["shellfish"],
  crustaceans: ["shellfish"],
  prawn: ["shellfish"],
  prawns: ["shellfish"],
  shrimp: ["shellfish"],
  crab: ["shellfish"],
  soy: ["soy"],
  soya: ["soy"],
  soybean: ["soy"],
  tofu: ["soy"],
  tree_nut: ["tree_nut"],
  "tree nut": ["tree_nut"],
  "tree nuts": ["tree_nut"],
  badam: ["tree_nut"],
  kaju: ["tree_nut"],
  pista: ["tree_nut"],
  almond: ["tree_nut"],
  almonds: ["tree_nut"],
  cashew: ["tree_nut"],
  cashews: ["tree_nut"],
  walnut: ["tree_nut"],
  walnuts: ["tree_nut"],
  pistachio: ["tree_nut"],
  nut: ["tree_nut", "peanut"],
  nuts: ["tree_nut", "peanut"]
};

export interface NormalizedAllergens {
  /** Tokens we can check against dish data. */
  known: KnownAllergen[];
  /** Words the data does not track (e.g. "fish", "sesame"); never assume safe. */
  unknown: string[];
}

/**
 * Normalise raw allergen words. Known synonyms collapse to canonical tokens
 * (de-duplicated, deterministic order). Anything we do not recognise is kept in
 * `unknown` so the caller can refuse to guess.
 */
export function normalizeAllergens(inputs: readonly string[]): NormalizedAllergens {
  const known = new Set<KnownAllergen>();
  const unknown = new Set<string>();

  for (const raw of inputs) {
    const word = raw.trim().toLowerCase();
    if (word === "") continue;

    const mapped = ALLERGEN_SYNONYMS[word];
    if (mapped) {
      for (const token of mapped) known.add(token);
    } else {
      unknown.add(word);
    }
  }

  return { known: [...known], unknown: [...unknown] };
}

/**
 * The form we store on a profile: canonical tokens plus any unrecognised words,
 * so nothing a user told us is silently dropped.
 */
export function canonicalizeAllergens(inputs: readonly string[]): string[] {
  const { known, unknown } = normalizeAllergens(inputs);
  return [...known, ...unknown];
}
