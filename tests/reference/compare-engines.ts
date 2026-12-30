import { expect } from "vitest";
import type { Dish, EventType, GenerateMenuInput, MenuGenerationResult } from "@/lib/domain";
import { generateMenuPlans, generateMenuPlansWithStats } from "@/lib/menu-engine/generate-menu-plans";
import { dishCatalog } from "@/lib/seed-data";
import { scaleCatalog } from "../../scripts/lib/measurement/catalogs";
import { searchMenusExhaustively } from "./exhaustive-search";

/** The app's menu engine with its branch-and-bound search swapped for trying every combination. */
export function generateMenuPlansByTryingEverything(input: GenerateMenuInput): MenuGenerationResult {
  return generateMenuPlansWithStats(input, searchMenusExhaustively).result;
}

/** The same, together with the count of the work it did. */
export function generateMenuPlansByTryingEverythingWithStats(input: GenerateMenuInput) {
  return generateMenuPlansWithStats(input, searchMenusExhaustively);
}

/** Counts how many compared rooms ended with plans and how many without, so a test can prove it saw both. */
export type Tally = { plans: number; noSolution: number };

export function newTally(): Tally {
  return { plans: 0, noSolution: 0 };
}

/**
 * Runs the app's engine with its real search and with the try-everything search
 * on the same room and fails, naming the room, unless the two answers are
 * identical in every field:
 * the same plans in the same order with the same dishes, servings, costs,
 * scores, titles and warnings, or the same no-solution report.
 */
export function expectSameAnswer(input: GenerateMenuInput, label: string, tally?: Tally): MenuGenerationResult {
  const expected = generateMenuPlansByTryingEverything(input);
  const actual = generateMenuPlans(input);
  expect(actual, `the engines disagree on ${label}`).toStrictEqual(expected);
  if (tally) {
    tally[expected.kind === "success" ? "plans" : "noSolution"] += 1;
  }
  return expected;
}

const extraHotpotDishes = ["hotpot-lentil-balls", "hotpot-chickpea-cakes", "hotpot-corn-carrots", "hotpot-ginger-onion-sauce"];

/**
 * A catalog to double for this format when a test tries every menu. A doubled
 * Hotpot has two million menus with all its dishes and 97,200 without these four.
 */
export function smallEnoughToDouble(eventType: EventType): Dish[] {
  return eventType === "HOTPOT" ? dishCatalog.filter((dish) => !extraHotpotDishes.includes(dish.id)) : dishCatalog;
}

/** Only the made-up variants of the given dishes, without the originals. */
export function variantsOf(dishes: Dish[], copies: number): Dish[] {
  return scaleCatalog(dishes, copies + 1).slice(dishes.length);
}

/**
 * An exact twin of every given dish under a new id: same name, price, tags and
 * ingredients. Twins score the same as their originals, so catalogs with twins
 * are full of ties and exercise every tie-breaking rule.
 */
export function twinsOf(dishes: Dish[]): Dish[] {
  return dishes.map((dish) => ({ ...dish, id: `${dish.id}-twin` }));
}
