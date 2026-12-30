import type { DietType, Dish, Guest, PlanWarning, SpiceLevel } from "@/lib/domain";
import { allergensIn, allergyWords, includesFood, ingredientFoods, namesFood, type Allergen } from "@/lib/menu-engine/allergens";
import { foodWords, guestFoodWords, splitFoods } from "@/lib/menu-engine/food-words";

const spiceRank: Record<SpiceLevel, number> = {
  NONE: 0,
  MILD: 1,
  MEDIUM: 2,
  HOT: 3
};

const meatTags = new Set(["meat", "beef", "chicken", "pork"]);
const seafoodTags = new Set(["seafood", "fish", "shellfish", "shrimp"]);
const animalProductTags = new Set(["meat", "beef", "chicken", "pork", "seafood", "fish", "shellfish", "dairy", "egg", "honey"]);

export function normalizeTerm(value: string): string {
  return value.trim().toLowerCase();
}

export function dishSearchTerms(dish: Dish): string[] {
  return [
    dish.name,
    dish.description ?? "",
    dish.cuisine,
    ...dish.tags,
    ...dish.ingredients.flatMap(({ ingredient }) => [ingredient.name, ...ingredient.tags])
  ]
    .map(normalizeTerm)
    .filter(Boolean);
}

function uniqueTerms(terms: string[]): string[] {
  return [...new Set(terms.map(normalizeTerm).filter(Boolean))];
}

type DishFoods = {
  allergens: Set<Allergen>;
  /** Every ingredient, with what it usually contains. */
  ingredients: string[][];
  texts: string[][];
  words: Set<string>;
};

const dishFoodsCache = new WeakMap<Dish, DishFoods>();

/** Each dish is compared with every guest, so its text is only read once. */
function dishFoods(dish: Dish): DishFoods {
  let foods = dishFoodsCache.get(dish);
  if (!foods) {
    const terms = dishSearchTerms(dish).map(foodWords);
    const ingredients = dish.ingredients.flatMap(({ ingredient }) => ingredientFoods(ingredient));
    foods = {
      allergens: new Set([...terms, ...ingredients].flatMap(allergensIn)),
      ingredients,
      texts: [dish.name, dish.description ?? ""].map(foodWords),
      words: new Set(terms.flat())
    };
    dishFoodsCache.set(dish, foods);
  }
  return foods;
}

/** A term matches when every word of a food in it is a whole word in the dish. */
export function dishMatchesTerms(dish: Dish, terms: string[]): string[] {
  const { words } = dishFoods(dish);

  return uniqueTerms(terms).filter((term) =>
    splitFoods(term).map(guestFoodWords).some((food) => food.length > 0 && food.every((word) => words.has(word)))
  );
}

/** An allergy matches a shared allergen, an ingredient, or a food named in the dish's text. */
export function dishMatchesAllergens(dish: Dish, terms: string[]): string[] {
  const { allergens, ingredients, texts } = dishFoods(dish);

  return uniqueTerms(terms).filter((term) =>
    splitFoods(term).map(allergyWords).some((food) =>
      allergensIn(food).some((allergen) => allergens.has(allergen)) ||
      ingredients.some((ingredient) => namesFood(food, ingredient)) ||
      texts.some((text) => includesFood(text, food))
    )
  );
}

function hasAnyTag(dish: Dish, tags: Set<string>): boolean {
  const dishTags = dishSearchTerms(dish);
  return dishTags.some((tag) => tags.has(tag));
}

export function dietViolation(dish: Dish, dietType: DietType): string | null {
  if (dietType === "OMNIVORE") {
    return null;
  }

  if (dietType === "VEGETARIAN" && (hasAnyTag(dish, meatTags) || hasAnyTag(dish, seafoodTags))) {
    return "contains meat or seafood";
  }

  if (dietType === "VEGAN") {
    if (hasAnyTag(dish, animalProductTags)) {
      return "contains animal products";
    }
    // What is only vegetarian can hide them: a brownie mix needs eggs, and kimchi is often made with fish sauce.
    if (!dish.tags.includes("vegan")) {
      return "is not marked as vegan";
    }
  }

  if (dietType === "PESCATARIAN" && hasAnyTag(dish, meatTags)) {
    return "contains non-seafood meat";
  }

  if ((dietType === "HALAL" || dietType === "KOSHER") && dishMatchesTerms(dish, ["pork"]).length > 0) {
    return "contains pork";
  }

  if (dietType === "KOSHER" && dishMatchesTerms(dish, ["shellfish", "shrimp"]).length > 0) {
    return "contains shellfish";
  }

  if (dietType === "GLUTEN_FREE" && dishMatchesAllergens(dish, ["gluten", "wheat", "barley", "rye"]).length > 0) {
    return "contains gluten";
  }

  return null;
}

export type ConstraintResult = {
  allowed: boolean;
  warnings: PlanWarning[];
  blockedBy: string[];
  spicePenalty: number;
};

export type DishGuestSafety = {
  guestId: string;
  guestName: string;
  safe: boolean;
  allergyMatches: string[];
  dietIssue: string | null;
  spiceGap: number;
  requiresSpiceAdjustment: boolean;
};

export type GuestPlanCoverage = {
  guestId: string;
  guestName: string;
  safeMainDishIds: string[];
  safeSideDishIds: string[];
  hasSafeMain: boolean;
  hasSafeSide: boolean;
  covered: boolean;
};

export function evaluateDishForGuest(dish: Dish, guest: Guest): DishGuestSafety {
  const allergyMatches = dishMatchesAllergens(dish, guest.preference.allergies);
  const dietIssue = dietViolation(dish, guest.preference.dietType);
  const spiceGap = Math.max(0, spiceRank[dish.spiceLevel] - spiceRank[guest.preference.spiceLevel]);
  const requiresSpiceAdjustment =
    allergyMatches.length === 0 && dietIssue === null && spiceGap > 0 && dish.spiceAdjustable;
  const intrinsicSpiceConflict = spiceGap > 0 && !dish.spiceAdjustable;

  return {
    guestId: guest.id,
    guestName: guest.name,
    safe: allergyMatches.length === 0 && dietIssue === null && !intrinsicSpiceConflict,
    allergyMatches,
    dietIssue,
    spiceGap,
    requiresSpiceAdjustment
  };
}

export function evaluatePlanCoverage(dishes: Dish[], guests: Guest[]): GuestPlanCoverage[] {
  return guests.map((guest) => {
    const safeDishes = dishes.filter((dish) => evaluateDishForGuest(dish, guest).safe);
    const safeMainDishIds = safeDishes.filter((dish) => dish.category === "MAIN").map((dish) => dish.id);
    const safeSideDishIds = safeDishes.filter((dish) => dish.category === "SIDE").map((dish) => dish.id);
    const hasSafeMain = safeMainDishIds.length > 0;
    const hasSafeSide = safeSideDishIds.length > 0;

    return {
      guestId: guest.id,
      guestName: guest.name,
      safeMainDishIds,
      safeSideDishIds,
      hasSafeMain,
      hasSafeSide,
      covered: hasSafeMain && hasSafeSide
    };
  });
}

/** `safetyResults` can be passed in when they are already known, one per guest in the order of `guests`. */
export function evaluateDishConstraints(
  dish: Dish,
  guests: Guest[],
  safetyResults: DishGuestSafety[] = guests.map((guest) => evaluateDishForGuest(dish, guest))
): ConstraintResult {
  const warnings: PlanWarning[] = [];
  const blockedBy: string[] = [];
  let spicePenalty = 0;

  for (const safety of safetyResults) {
    if (safety.allergyMatches.length > 0) {
      blockedBy.push(safety.guestName);
      warnings.push({
        type: "ALLERGY_CONFLICT",
        message: `${dish.name} conflicts with ${safety.guestName}'s allergy: ${safety.allergyMatches.join(", ")}.`,
        affectedGuestNames: [safety.guestName]
      });
      continue;
    }

    if (safety.dietIssue) {
      blockedBy.push(safety.guestName);
      warnings.push({
        type: "DIET_CONFLICT",
        message: `${dish.name} ${safety.dietIssue}, which conflicts with ${safety.guestName}'s diet.`,
        affectedGuestNames: [safety.guestName]
      });
      continue;
    }

    if (safety.spiceGap > 0 && !safety.requiresSpiceAdjustment) {
      blockedBy.push(safety.guestName);
      warnings.push({
        type: "SPICE_CONFLICT",
        message: `${dish.name} is spicier than ${safety.guestName}'s tolerance.`,
        affectedGuestNames: [safety.guestName]
      });
      continue;
    }

    if (safety.requiresSpiceAdjustment) {
      spicePenalty += safety.spiceGap * 3;
      warnings.push({
        type: "SPICE_ADJUSTMENT",
        message: `Serve the spicy components of ${dish.name} separately for ${safety.guestName}.`,
        affectedGuestNames: [safety.guestName]
      });
    }
  }

  const hasGlobalAllergyConflict = safetyResults.some((result) => result.allergyMatches.length > 0);
  const hasEligibleGuest = safetyResults.length === 0 || safetyResults.some((result) => result.safe);

  return {
    allowed: !hasGlobalAllergyConflict && hasEligibleGuest,
    warnings,
    blockedBy: [...new Set(blockedBy)],
    spicePenalty
  };
}

