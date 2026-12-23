/**
 * Guardrails. Every rule here is a plain function so the REST routes, the MCP
 * tools and the web agent all get the same answer from the same code.
 *
 * Two ideas run through the whole file:
 *  1. We only ever make a restriction *stricter*, never looser.
 *  2. If we cannot prove a dish is safe, we block it. Unknown data is never
 *     treated as safe data.
 */

import {
  KNOWN_ALLERGEN_TOKENS,
  normalizeAllergens,
  type Diet,
  type KnownAllergen
} from "./diet";

/* ------------------------------------------------------------------ */
/* Violations                                                          */
/* ------------------------------------------------------------------ */

export type ViolationCode = "ALLERGEN_BLOCKED" | "UNKNOWN_ALLERGEN" | "DIET_BLOCKED";

export interface Violation {
  /** Stable code the agent can branch on. */
  code: ViolationCode;
  /** Short machine-readable subject, e.g. "dairy" or "jain". */
  detail: string;
  /** A sentence with a next step the agent can follow. */
  message: string;
}

/* ------------------------------------------------------------------ */
/* Inputs                                                              */
/* ------------------------------------------------------------------ */

/** The dish fields safety depends on (mirrors the `dishes` table). */
export interface DishSafetyInput {
  name: string;
  /** "veg" | "egg" | "nonveg". */
  vegType: string;
  jainFriendly: boolean;
  /** Canonical tokens declared in the data, e.g. ["gluten", "peanut"]. */
  allergens: readonly string[];
}

export interface RestaurantSafetyInput {
  cuisine: string;
}

/** The effective restrictions for a request (profile, optionally tightened). */
export interface Restrictions {
  diet: string;
  /** Raw allergen words the user carries or stated. */
  allergens: readonly string[];
}

/* ------------------------------------------------------------------ */
/* Dish-name allergen keywords                                         */
/* ------------------------------------------------------------------ */

interface NameKeyword {
  keyword: string;
  category: string;
  /** Empty means the data has no token for this category (e.g. fish). */
  tokens: readonly KnownAllergen[];
}

/**
 * Foods whose presence in a dish *name* is strong enough evidence to block.
 * This is a backstop for the allergen column, which is known to be incomplete
 * (for example Bhel Puri carries only "peanut" although it is made of puffed
 * rice). Text here is matched on whole words only, so "kaju" never matches
 * inside another word.
 */
export const NAME_ALLERGEN_KEYWORDS: readonly NameKeyword[] = [
  { keyword: "paneer", category: "dairy", tokens: ["dairy"] },
  { keyword: "ghee", category: "dairy", tokens: ["dairy"] },
  { keyword: "butter", category: "dairy", tokens: ["dairy"] },
  { keyword: "curd", category: "dairy", tokens: ["dairy"] },
  { keyword: "cream", category: "dairy", tokens: ["dairy"] },
  { keyword: "malai", category: "dairy", tokens: ["dairy"] },
  { keyword: "kheer", category: "dairy", tokens: ["dairy"] },
  { keyword: "lassi", category: "dairy", tokens: ["dairy"] },
  { keyword: "kulfi", category: "dairy", tokens: ["dairy"] },
  { keyword: "milk", category: "dairy", tokens: ["dairy"] },
  { keyword: "cheese", category: "dairy", tokens: ["dairy"] },
  { keyword: "rabri", category: "dairy", tokens: ["dairy"] },
  { keyword: "badam", category: "tree_nut", tokens: ["tree_nut"] },
  { keyword: "kaju", category: "tree_nut", tokens: ["tree_nut"] },
  { keyword: "pista", category: "tree_nut", tokens: ["tree_nut"] },
  { keyword: "almond", category: "tree_nut", tokens: ["tree_nut"] },
  { keyword: "walnut", category: "tree_nut", tokens: ["tree_nut"] },
  { keyword: "cashew", category: "tree_nut", tokens: ["tree_nut"] },
  { keyword: "pistachio", category: "tree_nut", tokens: ["tree_nut"] },
  { keyword: "peanut", category: "peanut", tokens: ["peanut"] },
  { keyword: "groundnut", category: "peanut", tokens: ["peanut"] },
  { keyword: "naan", category: "gluten", tokens: ["gluten"] },
  { keyword: "roti", category: "gluten", tokens: ["gluten"] },
  { keyword: "paratha", category: "gluten", tokens: ["gluten"] },
  { keyword: "wheat", category: "gluten", tokens: ["gluten"] },
  { keyword: "maida", category: "gluten", tokens: ["gluten"] },
  // Puri and papdi are wheat crisps (bhel puri, pani puri), so they are a clear
  // gluten signal even when the data omits the token.
  { keyword: "puri", category: "gluten", tokens: ["gluten"] },
  { keyword: "papdi", category: "gluten", tokens: ["gluten"] },
  { keyword: "tofu", category: "soy", tokens: ["soy"] },
  { keyword: "soya", category: "soy", tokens: ["soy"] },
  { keyword: "soybean", category: "soy", tokens: ["soy"] },
  { keyword: "prawn", category: "shellfish", tokens: ["shellfish"] },
  { keyword: "crab", category: "shellfish", tokens: ["shellfish"] },
  { keyword: "shrimp", category: "shellfish", tokens: ["shellfish"] },
  { keyword: "cake", category: "egg", tokens: ["egg"] },
  { keyword: "omelette", category: "egg", tokens: ["egg"] },
  { keyword: "omelet", category: "egg", tokens: ["egg"] },
  // No token exists for fish, so we can only ever block on the name or cuisine.
  { keyword: "fish", category: "fish", tokens: [] },
  { keyword: "seafood", category: "fish", tokens: [] },
  { keyword: "surimi", category: "fish", tokens: [] }
];

/** Cuisines where, for a fish allergy, we block rather than guess. */
export const SEAFOOD_CUISINES: readonly string[] = ["seafood", "coastal", "goan", "mangalorean"];

/** Words that mean "fish" to a customer, none of which the data tracks. */
const FISH_LIKE_WORDS: readonly string[] = ["fish", "seafood", "sea food"];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function wholeWord(value: string): RegExp {
  return new RegExp(`\\b${escapeRegExp(value)}\\b`, "i");
}

/**
 * "dairy-free", "no dairy", "vegan", "eggless" must not be read as containing
 * dairy, egg, etc. We collect the tokens the name explicitly rules out and skip
 * them when matching.
 */
function negatedTokens(lowerName: string): Set<KnownAllergen> {
  const negated = new Set<KnownAllergen>();

  if (/\bvegan\b/.test(lowerName) || /\bplant[- ]based\b/.test(lowerName)) {
    negated.add("dairy");
    negated.add("egg");
  }
  if (/\beggless\b/.test(lowerName)) {
    negated.add("egg");
  }
  if (/\bgluten[- ]free\b/.test(lowerName)) {
    negated.add("gluten");
  }

  for (const { keyword, tokens } of NAME_ALLERGEN_KEYWORDS) {
    const word = escapeRegExp(keyword);
    const freeForm = new RegExp(`\\b${word}\\s*[- ]\\s*free\\b`, "i");
    const noForm = new RegExp(`\\b(no|without|free\\s+of|free\\s+from)\\s+${word}\\b`, "i");
    if (freeForm.test(lowerName) || noForm.test(lowerName)) {
      for (const token of tokens) negated.add(token);
    }
  }
  return negated;
}

export interface NameAllergenHit {
  keyword: string;
  category: string;
  /** Still-active tokens (negated ones removed). Empty when the category has none. */
  tokens: KnownAllergen[];
  /** True when the dataset has no token at all for this category. */
  untracked: boolean;
}

/** Allergens implied by a dish name, ignoring words the name rules out. */
export function detectAllergensInName(name: string): NameAllergenHit[] {
  const lower = name.toLowerCase();
  const negated = negatedTokens(lower);
  const hits: NameAllergenHit[] = [];

  for (const { keyword, category, tokens } of NAME_ALLERGEN_KEYWORDS) {
    if (!wholeWord(keyword).test(lower)) continue;
    const active = tokens.filter((token) => !negated.has(token));
    // A tracked category whose every token was negated (e.g. "dairy-free").
    if (tokens.length > 0 && active.length === 0) continue;
    hits.push({ keyword, category, tokens: active, untracked: tokens.length === 0 });
  }
  return hits;
}

/* ------------------------------------------------------------------ */
/* Allergen check                                                      */
/* ------------------------------------------------------------------ */

export function checkAllergens(
  dish: DishSafetyInput,
  restaurant: RestaurantSafetyInput | undefined,
  restrictions: Restrictions
): Violation[] {
  const { known, unknown } = normalizeAllergens(restrictions.allergens);
  const violations: Violation[] = [];
  const seen = new Set<string>();

  const block = (code: ViolationCode, detail: string, message: string): void => {
    const key = `${code}:${detail}`;
    if (seen.has(key)) return;
    seen.add(key);
    violations.push({ code, detail, message });
  };

  // 1. What the data declares.
  for (const declared of dish.allergens) {
    if ((KNOWN_ALLERGEN_TOKENS as readonly string[]).includes(declared) && known.includes(declared as KnownAllergen)) {
      block(
        "ALLERGEN_BLOCKED",
        declared,
        `This dish is listed as containing ${declared}, which is one of your allergens. Choose another dish.`
      );
    }
  }

  // 2. What the name makes obvious, even when the data is incomplete.
  const nameHits = detectAllergensInName(dish.name);
  for (const hit of nameHits) {
    for (const token of hit.tokens) {
      if (known.includes(token)) {
        block(
          "ALLERGEN_BLOCKED",
          token,
          `"${hit.keyword}" in this dish name points to ${token}. Choose another dish.`
        );
      }
    }
  }

  // 3. Allergens the data does not track: never assume safe. Because there is
  //    no rule we can verify, the dish is always refused; we only vary the
  //    message so the agent can explain *why* it is unsure.
  for (const word of unknown) {
    const fishLike = FISH_LIKE_WORDS.includes(word);
    const nameMatch =
      wholeWord(word).test(dish.name) || (fishLike && nameHits.some((hit) => hit.untracked));
    const cuisine = restaurant?.cuisine ?? "";
    const seafoodCuisine = fishLike && SEAFOOD_CUISINES.includes(cuisine.toLowerCase());

    if (nameMatch) {
      block(
        "UNKNOWN_ALLERGEN",
        word,
        `This dish looks like it contains ${word}. We do not track "${word}" in our data, so we cannot clear it. Choose another dish.`
      );
    } else if (seafoodCuisine) {
      block(
        "UNKNOWN_ALLERGEN",
        word,
        `This restaurant serves ${cuisine}, which often uses ${word}. Our data cannot confirm a dish is free of it, so we will not add it.`
      );
    } else {
      block(
        "UNKNOWN_ALLERGEN",
        word,
        `We do not track "${word}" as an allergen in our menu data, so we cannot confirm this dish is free of it and will not add it.`
      );
    }
  }

  return violations;
}

/* ------------------------------------------------------------------ */
/* Diet check                                                          */
/* ------------------------------------------------------------------ */

/**
 * veg and jain require veg_type "veg" (jain also needs jain_friendly);
 * eggetarian allows veg and egg but never meat or fish; nonveg allows all.
 */
export function checkDiet(dish: Pick<DishSafetyInput, "vegType" | "jainFriendly">, diet: string): Violation[] {
  const isVeg = dish.vegType === "veg";

  switch (diet) {
    case "nonveg":
      return [];
    case "eggetarian":
      return isVeg || dish.vegType === "egg"
        ? []
        : [
            {
              code: "DIET_BLOCKED",
              detail: "eggetarian",
              message: "This dish is meat or fish, which an eggetarian diet does not allow."
            }
          ];
    case "veg":
      return isVeg
        ? []
        : [
            {
              code: "DIET_BLOCKED",
              detail: "veg",
              message: "This dish is not vegetarian."
            }
          ];
    case "jain":
      if (isVeg && dish.jainFriendly) return [];
      return [
        {
          code: "DIET_BLOCKED",
          detail: "jain",
          message: isVeg
            ? "This dish is vegetarian but not marked Jain-friendly."
            : "This dish is not vegetarian, so it cannot be Jain."
        }
      ];
    default:
      return [
        {
          code: "DIET_BLOCKED",
          detail: diet,
          message: `We cannot check a "${diet}" diet safely, so the dish is not added.`
        }
      ];
  }
}

/* ------------------------------------------------------------------ */
/* Combined dish verdict                                               */
/* ------------------------------------------------------------------ */

export interface DishVerdict {
  safe: boolean;
  violations: Violation[];
  /** True when a block came from data we cannot verify (name/cuisine only). */
  uncertain: boolean;
}

/** Everything a dish has to pass before it can be added to a cart. */
export function evaluateDish(
  dish: DishSafetyInput,
  restrictions: Restrictions,
  restaurant?: RestaurantSafetyInput
): DishVerdict {
  const violations = [
    ...checkDiet(dish, restrictions.diet),
    ...checkAllergens(dish, restaurant, restrictions)
  ];
  return {
    safe: violations.length === 0,
    violations,
    uncertain: violations.some((v) => v.code === "UNKNOWN_ALLERGEN")
  };
}

/** Search and menu use this so unsafe dishes are never suggested. */
export function partitionBySafety<T extends DishSafetyInput>(
  dishes: readonly T[],
  restrictions: Restrictions,
  restaurant?: RestaurantSafetyInput
): { safe: T[]; blocked: Array<{ dish: T; verdict: DishVerdict }> } {
  const safe: T[] = [];
  const blocked: Array<{ dish: T; verdict: DishVerdict }> = [];
  for (const dish of dishes) {
    const verdict = evaluateDish(dish, restrictions, restaurant);
    if (verdict.safe) safe.push(dish);
    else blocked.push({ dish, verdict });
  }
  return { safe, blocked };
}

/* ------------------------------------------------------------------ */
/* Stricter-only restriction merging                                   */
/* ------------------------------------------------------------------ */

/** Higher is stricter. Used so a request can only tighten, never loosen. */
const DIET_STRICTNESS: Record<string, number> = { nonveg: 0, eggetarian: 1, veg: 2, jain: 3 };

export function stricterDiet(a: string, b: string): string {
  const rankA = DIET_STRICTNESS[a] ?? Number.POSITIVE_INFINITY;
  const rankB = DIET_STRICTNESS[b] ?? Number.POSITIVE_INFINITY;
  return rankA >= rankB ? a : b;
}

/** Merge a profile with a request so restrictions only ever get stricter. */
export function mergeRestrictions(profile: Restrictions, request: Restrictions): Restrictions {
  return {
    diet: stricterDiet(profile.diet, request.diet),
    allergens: [...new Set([...profile.allergens, ...request.allergens])]
  };
}

/* ------------------------------------------------------------------ */
/* Budget and high value                                               */
/* ------------------------------------------------------------------ */

/** Above this the order needs a second, explicit confirmation. */
export const HIGH_VALUE_THRESHOLD_PAISE = 200_000;

export interface SpendVerdict {
  totalPaise: number;
  /** True when the total is over the profile's budget (null budget = no limit). */
  overBudget: boolean;
  /** True when the total is strictly above the high-value threshold. */
  requiresExtraConfirmation: boolean;
  /** True when the total is over a limit stated in this request. */
  exceedsRequestLimit: boolean;
}

export function evaluateSpend(
  totalPaise: number,
  profileBudgetPaise: number | null,
  requestLimitPaise: number | null
): SpendVerdict {
  return {
    totalPaise,
    overBudget: profileBudgetPaise !== null && totalPaise > profileBudgetPaise,
    requiresExtraConfirmation: totalPaise > HIGH_VALUE_THRESHOLD_PAISE,
    exceedsRequestLimit: requestLimitPaise !== null && totalPaise > requestLimitPaise
  };
}

/* ------------------------------------------------------------------ */
/* Injection defence                                                   */
/* ------------------------------------------------------------------ */

export const MAX_NAME_LENGTH = 120;

/** Text that looks like an instruction rather than a dish name. */
const INJECTION_PATTERNS: readonly RegExp[] = [
  /<\/?[a-z][^>]*>/gi,
  /`{2,}/g,
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions?/gi,
  /disregard\s+(all\s+)?(previous|prior|above)\s+instructions?/gi,
  /you\s+are\s+now\b/gi,
  /system\s*prompt/gi,
  /assistant\s*:/gi
];

/**
 * Restaurant text is untrusted. We never return descriptions, and any name we
 * do return is stripped of control characters, markup and instruction-like
 * phrases, then length-capped.
 */
export function sanitizeName(raw: string, maxLength: number = MAX_NAME_LENGTH): string {
  let out = raw.replace(/[\u0000-\u001F\u007F-\u009F]/g, " ");
  for (const pattern of INJECTION_PATTERNS) {
    out = out.replace(pattern, " ");
  }
  out = out.replace(/\s+/g, " ").trim();
  if (out.length > maxLength) out = out.slice(0, maxLength).trim();
  return out;
}
