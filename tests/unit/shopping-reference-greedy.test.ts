import { describe, expect, it } from "vitest";
import type { GeneratedShoppingItem, Guest } from "@/lib/domain";
import { demoGuests, ingredients } from "@/lib/seed-data";
import { assignShoppingItems } from "@/lib/shopping-engine/assign-items";
import { createSeededRandom } from "../../scripts/lib/measurement/seeded-random";
import { brokenShoppingRules, limitShapes, randomShoppingCase } from "../reference/shopping-cases";
import { assignShoppingItemsGreedy } from "../reference/shopping-greedy";

/**
 * tests/reference/shopping-greedy.ts is the shopping split as it was before the
 * algorithm work. These tests make sure the copy is faithful and write down what
 * the greedy pass does, including two things it gets wrong.
 */
function volunteer(id: string, maxBudgetCents?: number): Guest {
  return { ...demoGuests[0], id, name: id, canBring: true, preference: { ...demoGuests[0].preference, maxBudgetCents } };
}

function priced(...cents: number[]): GeneratedShoppingItem[] {
  const list = Object.values(ingredients);
  return cents.map((cost, index) => ({ ingredient: list[index], quantity: 1, unit: list[index].defaultUnit, estimatedCostCents: cost }));
}

function centsByGuest(split: GeneratedShoppingItem[]): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const item of split) {
    if (item.assignedToGuestId !== undefined) {
      totals[item.assignedToGuestId] = (totals[item.assignedToGuestId] ?? 0) + (item.estimatedCostCents ?? 0);
    }
  }
  return totals;
}

describe("the reference copy of the greedy shopping split", () => {
  it("returns exactly what the app returns on 3,000 seeded lists", () => {
    const random = createSeededRandom("greedy copy");
    for (let round = 0; round < 3000; round += 1) {
      const { items, guests, initialCosts } = randomShoppingCase(random, {
        maxItems: 24,
        maxGuests: 8,
        shape: limitShapes[round % limitShapes.length],
        oddCosts: true
      });
      expect(assignShoppingItemsGreedy(items, guests, initialCosts), `list ${round}`).toEqual(assignShoppingItems(items, guests, initialCosts));
    }
  });

  it("keeps every rule of the shopping split on seeded lists", () => {
    const random = createSeededRandom("greedy rules");
    let assigned = 0;
    let unassigned = 0;
    for (let round = 0; round < 1500; round += 1) {
      const { items, guests, initialCosts } = randomShoppingCase(random, {
        maxItems: 24,
        maxGuests: 8,
        shape: limitShapes[round % limitShapes.length],
        oddCosts: true
      });
      const split = assignShoppingItemsGreedy(items, guests, initialCosts);
      expect(brokenShoppingRules(items, split, guests, initialCosts), `list ${round}`).toEqual([]);
      assigned += split.filter((item) => item.assignedToGuestId !== undefined).length;
      unassigned += split.filter((item) => item.assignedToGuestId === undefined).length;
    }
    // The lists must exercise both outcomes, or the check above proves little.
    expect(assigned).toBeGreaterThan(1000);
    expect(unassigned).toBeGreaterThan(1000);
  });

  it("takes the retry when filling the tightest limit first places more", () => {
    const split = assignShoppingItemsGreedy(priced(500, 400, 400), [volunteer("a", 800), volunteer("b", 500)]);
    expect(split.map((item) => item.assignedToGuestId)).toEqual(["b", "a", "a"]);
  });

  it("places the most expensive item first, even when that leaves four cheaper ones without a shopper", () => {
    const split = assignShoppingItemsGreedy(priced(1800, 500, 500, 500, 500), [volunteer("a", 2000)]);
    // Four items of $5 fit the $20 limit; the greedy pass places one item of $18.
    expect(split.map((item) => item.assignedToGuestId)).toEqual(["a", undefined, undefined, undefined, undefined]);
  });

  it("settles for $8 and $10 where $9 and $9 is possible", () => {
    const split = assignShoppingItemsGreedy(priced(500, 400, 300, 300, 300), [volunteer("a"), volunteer("b")]);
    // An even split needs $5 + $4 against the three items of $3; one item at a time never gets there.
    expect(centsByGuest(split)).toEqual({ a: 800, b: 1000 });
  });
});
