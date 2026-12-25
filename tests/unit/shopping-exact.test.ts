import { describe, expect, it } from "vitest";
import type { GeneratedShoppingItem, Guest } from "@/lib/domain";
import { demoGuests, ingredients } from "@/lib/seed-data";
import { compareSplitQuality, splitQuality, type SplitQuality } from "@/lib/shopping-engine/fair-shares";
import { createSeededRandom } from "../../scripts/lib/measurement/seeded-random";
import { brokenShoppingRules, limitShapes, randomShoppingCase } from "../reference/shopping-cases";
import { assignShoppingItemsExactly, EXACT_ITEM_LIMIT, isSmallEnoughForExact } from "../reference/shopping-exact";
import { assignShoppingItemsGreedy } from "../reference/shopping-greedy";

/**
 * tests/reference/shopping-exact.ts claims to return the best possible split.
 * Here that claim is checked against the plainest method there is: try every
 * possible assignment, throw away the ones that break a rule, keep the best.
 */
function volunteer(id: string, maxBudgetCents?: number, canBring = true): Guest {
  return { ...demoGuests[0], id, name: id, canBring, preference: { ...demoGuests[0].preference, maxBudgetCents } };
}

function priced(...cents: Array<number | undefined>): GeneratedShoppingItem[] {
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

/** Every item goes to every guest or to nobody, in every combination. */
function bestByTryingEverything(items: GeneratedShoppingItem[], guests: Guest[], initialCosts: Record<string, number>): SplitQuality {
  const choices = [undefined, ...guests.map((guest) => guest.id)];
  const split = items.map((item) => ({ ...item }));
  let best: SplitQuality | undefined;
  const visit = (position: number) => {
    if (position === split.length) {
      if (brokenShoppingRules(items, split, guests, initialCosts).length === 0) {
        const quality = splitQuality(split, guests, initialCosts);
        if (!best || compareSplitQuality(quality, best) > 0) {
          best = quality;
        }
      }
      return;
    }
    for (const choice of choices) {
      split[position].assignedToGuestId = choice;
      visit(position + 1);
    }
  };
  visit(0);
  return best!;
}

describe("the exact shopping split", () => {
  it("is as good as the best of every possible assignment, on 1,200 seeded small lists", () => {
    const random = createSeededRandom("exact against everything");
    let somethingLeftOver = 0;
    let everythingPlaced = 0;
    for (let round = 0; round < 1200; round += 1) {
      const { items, guests, initialCosts } = randomShoppingCase(random, {
        maxItems: 6,
        maxGuests: 3,
        shape: limitShapes[round % limitShapes.length],
        oddCosts: round % 2 === 0
      });
      const exact = assignShoppingItemsExactly(items, guests, initialCosts);
      expect(brokenShoppingRules(items, exact, guests, initialCosts), `list ${round}`).toEqual([]);
      const quality = splitQuality(exact, guests, initialCosts);
      const best = bestByTryingEverything(items, guests, initialCosts);
      expect(
        { items: quality.itemsPlaced, cents: quality.centsPlaced, gap: quality.scaledSquaredGap },
        `list ${round}`
      ).toEqual({ items: best.itemsPlaced, cents: best.centsPlaced, gap: best.scaledSquaredGap });
      if (quality.itemsPlaced < items.length) {
        somethingLeftOver += 1;
      } else {
        everythingPlaced += 1;
      }
    }
    expect(somethingLeftOver).toBeGreaterThan(200);
    expect(everythingPlaced).toBeGreaterThan(200);
  });

  it("is never worse than the greedy pass and often better, on 600 seeded lists of up to 10 items", () => {
    const random = createSeededRandom("exact against greedy");
    const better = { items: 0, cents: 0, fairness: 0 };
    for (let round = 0; round < 600; round += 1) {
      const { items, guests, initialCosts } = randomShoppingCase(random, { maxItems: 10, maxGuests: 6, shape: limitShapes[round % limitShapes.length] });
      const exact = assignShoppingItemsExactly(items, guests, initialCosts);
      expect(brokenShoppingRules(items, exact, guests, initialCosts), `list ${round}`).toEqual([]);
      const exactQuality = splitQuality(exact, guests, initialCosts);
      const greedyQuality = splitQuality(assignShoppingItemsGreedy(items, guests, initialCosts), guests, initialCosts);
      expect(compareSplitQuality(exactQuality, greedyQuality), `list ${round}`).toBeGreaterThanOrEqual(0);
      if (exactQuality.itemsPlaced > greedyQuality.itemsPlaced) {
        better.items += 1;
      } else if (exactQuality.centsPlaced > greedyQuality.centsPlaced) {
        better.cents += 1;
      } else if (compareSplitQuality(exactQuality, greedyQuality) > 0) {
        better.fairness += 1;
      }
    }
    // The comparison must have had something to find at each of the three levels.
    expect(better.items).toBeGreaterThan(10);
    expect(better.cents).toBeGreaterThan(3);
    expect(better.fairness).toBeGreaterThan(50);
  });

  it("puts the number of items first: three cheap items instead of one expensive one", () => {
    const split = assignShoppingItemsExactly(priced(1900, 500, 500, 500), [volunteer("a", 2000)]);
    expect(split.map((item) => item.assignedToGuestId)).toEqual([undefined, "a", "a", "a"]);
  });

  it("then the cents: of the pairs that fit a $10 limit, the one worth the most", () => {
    // $6 + $5 is over the limit; $6 + $4 fits exactly; $5 + $4 fits with a dollar to spare.
    const split = assignShoppingItemsExactly(priced(600, 500, 400), [volunteer("a", 1000)]);
    expect(split.map((item) => item.assignedToGuestId)).toEqual(["a", undefined, "a"]);
  });

  it("then fairness: $9 and $9 where the greedy pass gives $8 and $10", () => {
    const split = assignShoppingItemsExactly(priced(500, 400, 300, 300, 300), [volunteer("a"), volunteer("b")]);
    expect(Object.values(centsByGuest(split)).sort()).toEqual([900, 900]);
  });

  it("finds the four $5 items that fit a $20 limit", () => {
    const split = assignShoppingItemsExactly(priced(1800, 500, 500, 500, 500), [volunteer("a", 2000)]);
    expect(split.map((item) => item.assignedToGuestId)).toEqual([undefined, "a", "a", "a", "a"]);
  });

  it("gets as close to the fair shares as whole items allow", () => {
    // $45 of groceries; limits $10, $40 and none; fair shares $10, $17.50 and $17.50.
    const guests = [volunteer("ana", 1000), volunteer("ben", 4000), volunteer("cy")];
    const split = assignShoppingItemsExactly(priced(1200, 1000, 800, 600, 500, 400), guests);
    const paid = centsByGuest(split);
    expect(paid.ana).toBe(1000);
    expect([paid.ben, paid.cy].sort()).toEqual([1700, 1800]);
  });

  it("keeps the rules: no price means no shopper, and only volunteers shop", () => {
    const guests = [volunteer("a", 100), volunteer("b", undefined, false)];
    const split = assignShoppingItemsExactly(priced(undefined, 200, Number.NaN, -5), guests);
    expect(split.every((item) => item.assignedToGuestId === undefined)).toBe(true);
    expect(assignShoppingItemsExactly(priced(300, 200), [volunteer("b", undefined, false)]).every((item) => item.assignedToGuestId === undefined)).toBe(true);
    expect(assignShoppingItemsExactly([], [volunteer("a")])).toEqual([]);
  });

  it("counts a claimed Potluck dish toward what a guest pays", () => {
    // Ana's dish cost $30, so the two $15 items go to the others.
    const split = assignShoppingItemsExactly(priced(1500, 1500), [volunteer("ana"), volunteer("ben"), volunteer("cy")], { ana: 3000 });
    expect(split.map((item) => item.assignedToGuestId).sort()).toEqual(["ben", "cy"]);
    // A dish that already costs more than the limit leaves no room at all, not even for a free item.
    const full = assignShoppingItemsExactly(priced(0, 100), [volunteer("ana", 500)], { ana: 700 });
    expect(full.every((item) => item.assignedToGuestId === undefined)).toBe(true);
  });

  it("gives a free item to someone who may still take one", () => {
    const split = assignShoppingItemsExactly(priced(0, 400), [volunteer("ana", 0), volunteer("ben", 300)]);
    expect(split[0].assignedToGuestId).toBeDefined();
    expect(split[1].assignedToGuestId).toBeUndefined();
  });

  it("does not depend on the order of the guests and leaves its inputs alone", () => {
    const guests = [volunteer("a", 1500), volunteer("b", 2500), volunteer("c")];
    const items = priced(900, 800, 700, 600, 500, 400, 300);
    const before = structuredClone({ items, guests });
    const split = assignShoppingItemsExactly(items, guests);
    expect(assignShoppingItemsExactly(items, [...guests].reverse())).toEqual(split);
    expect(split.map((item) => item.ingredient.id)).toEqual(items.map((item) => item.ingredient.id));
    expect({ items, guests }).toEqual(before);
  });

  it("says what small means and refuses a longer list", () => {
    expect(EXACT_ITEM_LIMIT).toBe(16);
    const sixteen = priced(...Array.from({ length: 16 }, (_, index) => 100 + index));
    const seventeen = priced(...Array.from({ length: 17 }, (_, index) => 100 + index));
    expect(isSmallEnoughForExact(sixteen)).toBe(true);
    expect(isSmallEnoughForExact(seventeen)).toBe(false);
    // Items without a usable cost do not count: they are never assigned.
    expect(isSmallEnoughForExact([...sixteen, ...priced(undefined, undefined)])).toBe(true);
    expect(() => assignShoppingItemsExactly(seventeen, [volunteer("a")])).toThrow(RangeError);
  });

  it("solves a list at the limit: sixteen items from $1.00 to $1.15 split into $8.60 and $8.60", () => {
    const sixteen = priced(...Array.from({ length: 16 }, (_, index) => 100 + index));
    expect(centsByGuest(assignShoppingItemsExactly(sixteen, [volunteer("a"), volunteer("b", 1000)]))).toEqual({ a: 860, b: 860 });
  });
});
