import type { Dish } from "../../../src/lib/domain";
import { DEFAULT_BASE_SEED } from "./guest-groups";
import { createSeededRandom, seedFrom } from "./seeded-random";

/**
 * How far a made-up variant may drift from the dish it copies.
 * Like the guest workload, these are chosen numbers, not measurements.
 */
export const catalogVariation = {
  /** A variant costs 75% to 125% of its original, rounded to 50 cents. */
  cost: { minFactor: 0.75, maxFactor: 1.25, stepCents: 50, minimumCents: 100 },
  /** A variant takes 70% to 130% of the original preparation time, at least one minute. */
  prepTime: { minFactor: 0.7, maxFactor: 1.3, minimumMinutes: 1 }
} as const;

function between(random: { next(): number }, min: number, max: number): number {
  return min + random.next() * (max - min);
}

function variantOf(dish: Dish, variantNumber: number, baseSeed: number): Dish {
  const { cost, prepTime } = catalogVariation;
  // Seeded by the dish and the variant number only, so "variant 2" is the same dish in every catalog size.
  const random = createSeededRandom(seedFrom(baseSeed, "catalog", dish.id, variantNumber));
  const variedCost = dish.estimatedCostCents * between(random, cost.minFactor, cost.maxFactor);
  const variedPrepTime = dish.prepTimeMinutes * between(random, prepTime.minFactor, prepTime.maxFactor);

  return {
    ...dish,
    id: `${dish.id}-v${variantNumber}`,
    name: `${dish.name} (variant ${variantNumber})`,
    estimatedCostCents: Math.max(cost.minimumCents, Math.round(variedCost / cost.stepCents) * cost.stepCents),
    prepTimeMinutes: Math.max(prepTime.minimumMinutes, Math.round(variedPrepTime))
  };
}

/**
 * Builds a larger made-up catalog: every dish that was passed in, followed by
 * (factor - 1) variants of each one.
 *
 * A variant keeps its original's ingredients, tags, category, meal formats and
 * spice level, so exactly the same guests can safely eat it. Only the price
 * and the preparation time change. That grows the number of possible menus
 * without changing what the hard rules allow.
 *
 * Catalogs are nested: the 2x catalog is the first part of the 3x catalog.
 */
export function scaleCatalog(dishes: readonly Dish[], factor: number, baseSeed: number = DEFAULT_BASE_SEED): Dish[] {
  if (!Number.isInteger(factor) || factor < 1) {
    throw new RangeError(`A catalog can only be scaled by a whole number of 1 or more, received ${factor}.`);
  }
  const scaled = [...dishes];
  for (let variantNumber = 2; variantNumber <= factor; variantNumber += 1) {
    scaled.push(...dishes.map((dish) => variantOf(dish, variantNumber, baseSeed)));
  }
  return scaled;
}
