import { describe, expect, it } from "vitest";
import type { GeneratedShoppingItem, Guest } from "@/lib/domain";
import { demoGuests, ingredients } from "@/lib/seed-data";
import { assignShoppingItems, assignShoppingItemsWithStats, POOL_LIMIT, startingPoints } from "@/lib/shopping-engine/assign-items";
import { compareSplitQuality, isUsableCost, splitQuality } from "@/lib/shopping-engine/fair-shares";
import { createSeededRandom } from "../../scripts/lib/measurement/seeded-random";
import { brokenShoppingRules, limitShapes, randomShoppingCase } from "../reference/shopping-cases";
import { assignShoppingItemsExactly } from "../reference/shopping-exact";
import { assignShoppingItemsGreedy } from "../reference/shopping-greedy";

/**
 * The app's shopping split against its two yardsticks in tests/reference: the
 * greedy pass it replaced (it must never be worse) and the exact solver (it can
 * never be better, and should usually be equal).
 */
function volunteer(id: string, maxBudgetCents?: number, canBring = true): Guest {
  return { ...demoGuests[0], id, name: id, canBring, preference: { ...demoGuests[0].preference, maxBudgetCents } };
}

function priced(...cents: Array<number | undefined>): GeneratedShoppingItem[] {
  const list = Object.values(ingredients);
  return cents.map((cost, index) => ({ ingredient: list[index], quantity: 1, unit: list[index].defaultUnit, estimatedCostCents: cost }));
}

/** What each guest was given, as prices in the order of the list. */
function givenTo(split: GeneratedShoppingItem[], guestId: string | undefined): number[] {
  return split.filter((item) => item.assignedToGuestId === guestId).map((item) => item.estimatedCostCents ?? 0);
}

function total(cents: number[]): number {
  return cents.reduce((sum, value) => sum + value, 0);
}

describe("the shopping split, on small hand-made lists", () => {
  it("places four $5 items under a $20 limit, where the greedy pass placed one $18 item", () => {
    const items = priced(1800, 500, 500, 500, 500);
    const guests = [volunteer("a", 2000)];
    expect(givenTo(assignShoppingItemsGreedy(items, guests), "a")).toEqual([1800]);
    expect(givenTo(assignShoppingItems(items, guests), "a")).toEqual([500, 500, 500, 500]);
  });

  it("puts the number of items before the cents: three items worth $9.90 instead of two worth $10.00", () => {
    const items = priced(520, 490, 480, 300, 200);
    const guests = [volunteer("a", 1000)];
    expect(givenTo(assignShoppingItemsGreedy(items, guests), "a")).toEqual([520, 480]);
    expect(givenTo(assignShoppingItems(items, guests), "a")).toEqual([490, 300, 200]);
  });

  it("then the cents: $8 + $7 fills a $15 limit, where the greedy pass stopped at $11 + $3", () => {
    const items = priced(1100, 800, 700, 300);
    const guests = [volunteer("a", 1500)];
    expect(givenTo(assignShoppingItemsGreedy(items, guests), "a")).toEqual([1100, 300]);
    expect(givenTo(assignShoppingItems(items, guests), "a")).toEqual([800, 700]);
  });

  it("uses two limits exactly so that every item has a shopper", () => {
    const items = priced(1200, 800, 700, 400, 400);
    const guests = [volunteer("a", 1500), volunteer("b", 2000)];
    // The greedy pass gives $12 to one and $8 + $7 + $4 to the other, and the last $4 item fits neither.
    expect(givenTo(assignShoppingItemsGreedy(items, guests), undefined)).toEqual([400]);
    const split = assignShoppingItems(items, guests);
    expect(givenTo(split, "a")).toEqual([700, 400, 400]);
    expect(givenTo(split, "b")).toEqual([1200, 800]);
  });

  it("then fairness: $9 and $9 where the greedy pass gave $8 and $10", () => {
    const split = assignShoppingItems(priced(500, 400, 300, 300, 300), [volunteer("a"), volunteer("b")]);
    expect([total(givenTo(split, "a")), total(givenTo(split, "b"))]).toEqual([900, 900]);
  });

  it("gets as close to the fair shares as whole items allow", () => {
    // $45 of groceries; limits $10, $40 and none; fair shares $10, $17.50 and $17.50.
    const guests = [volunteer("ana", 1000), volunteer("ben", 4000), volunteer("cy")];
    const split = assignShoppingItems(priced(1200, 1000, 800, 600, 500, 400), guests);
    expect(total(givenTo(split, "ana"))).toBe(1000);
    expect([total(givenTo(split, "ben")), total(givenTo(split, "cy"))].sort()).toEqual([1700, 1800]);
  });

  it("brings three volunteers closer to their fair shares than one item at a time can", () => {
    // $34 of groceries, c has a $10 limit: the fair shares are $12, $12 and $10.
    const items = priced(900, 800, 600, 600, 500);
    const guests = [volunteer("a"), volunteer("b"), volunteer("c", 1000)];
    expect(splitQuality(assignShoppingItemsGreedy(items, guests), guests).paidCents).toEqual([1400, 1400, 600]);
    expect(splitQuality(assignShoppingItems(items, guests), guests).paidCents).toEqual([1300, 1200, 900]);
  });

  it("keeps the rules: no usable cost means no shopper, and only volunteers shop", () => {
    const split = assignShoppingItems(priced(undefined, 200, Number.NaN, -5, Number.POSITIVE_INFINITY, 300), [volunteer("a", 250), volunteer("b", undefined, false)]);
    expect(split.map((item) => item.assignedToGuestId)).toEqual([undefined, "a", undefined, undefined, undefined, undefined]);
    expect(assignShoppingItems(priced(300, 200), [volunteer("b", undefined, false)]).every((item) => item.assignedToGuestId === undefined)).toBe(true);
    expect(assignShoppingItems(priced(300, 200), [])).toEqual(priced(300, 200).map((item) => ({ ...item, assignedToGuestId: undefined })));
    expect(assignShoppingItems([], [volunteer("a")])).toEqual([]);
  });

  it("counts a claimed Potluck dish toward what a guest pays", () => {
    // Ana's dish cost $30, so the two $15 items go to the others.
    const guests = [volunteer("ana"), volunteer("ben"), volunteer("cy")];
    expect(assignShoppingItems(priced(1500, 1500), guests, { ana: 3000 }).map((item) => item.assignedToGuestId).sort()).toEqual(["ben", "cy"]);
    // With a $40 limit and a $30 dish she can still take $10 of groceries, not $15.
    const limited = assignShoppingItems(priced(1500, 1000), [volunteer("ana", 4000)], { ana: 3000 });
    expect(limited.map((item) => item.assignedToGuestId)).toEqual([undefined, "ana"]);
    // A dish that already costs more than the limit leaves no room at all, not even for a free item.
    const full = assignShoppingItems(priced(0, 100), [volunteer("ana", 500)], { ana: 700 });
    expect(full.every((item) => item.assignedToGuestId === undefined)).toBe(true);
  });

  it("clears an assignment that came in with the list, like the greedy pass did", () => {
    const items = priced(300).map((item) => ({ ...item, assignedToGuestId: "someone" }));
    expect(assignShoppingItems(items, [])[0].assignedToGuestId).toBeUndefined();
    expect(assignShoppingItems(items, [volunteer("a")])[0].assignedToGuestId).toBe("a");
  });

  it("stays close to fair on a list longer than one step can look at", () => {
    // 40 items from $1.00 to $1.39, $47.80 in total. Two volunteers can hold 40 items between them,
    // more than the 16 a step looks at.
    expect(POOL_LIMIT).toBe(16);
    const items = priced(...Array.from({ length: 40 }, (_, index) => 100 + index));
    const two = [volunteer("a"), volunteer("b")];
    expect(splitQuality(assignShoppingItems(items, two), two).paidCents).toEqual([2390, 2390]);
    const three = [volunteer("a"), volunteer("b"), volunteer("c")];
    const quality = splitQuality(assignShoppingItems(items, three), three);
    expect(quality.itemsPlaced).toBe(40);
    expect(quality.fairnessGapCents).toBeLessThan(5);
    expect(quality.fairnessGapCents).toBeLessThan(splitQuality(assignShoppingItemsGreedy(items, three), three).fairnessGapCents);
  });
});

describe("the shopping split, on seeded lists", () => {
  it("keeps every rule, also with prices that are missing, zero, negative or not a number", () => {
    const random = createSeededRandom("split rules");
    for (let round = 0; round < 1200; round += 1) {
      const { items, guests, initialCosts } = randomShoppingCase(random, { maxItems: 24, maxGuests: 8, shape: limitShapes[round % limitShapes.length], oddCosts: true });
      expect(brokenShoppingRules(items, assignShoppingItems(items, guests, initialCosts), guests, initialCosts), `list ${round}`).toEqual([]);
    }
  });

  it("is never worse than the greedy pass it replaced, and better on most lists", () => {
    const random = createSeededRandom("split against greedy");
    const better = { items: 0, cents: 0, fairness: 0 };
    let same = 0;
    for (let round = 0; round < 1500; round += 1) {
      const { items, guests, initialCosts } = randomShoppingCase(random, { maxItems: 24, maxGuests: 8, shape: limitShapes[round % limitShapes.length], oddCosts: round % 3 === 0 });
      const now = splitQuality(assignShoppingItems(items, guests, initialCosts), guests, initialCosts);
      const before = splitQuality(assignShoppingItemsGreedy(items, guests, initialCosts), guests, initialCosts);
      const verdict = compareSplitQuality(now, before);
      expect(verdict, `list ${round}`).toBeGreaterThanOrEqual(0);
      if (now.itemsPlaced > before.itemsPlaced) {
        better.items += 1;
      } else if (now.centsPlaced > before.centsPlaced) {
        better.cents += 1;
      } else if (verdict > 0) {
        better.fairness += 1;
      } else {
        same += 1;
      }
    }
    // Each level of the goal must have been improved somewhere, and equal splits must exist too.
    expect(better.items).toBeGreaterThan(100);
    expect(better.cents).toBeGreaterThan(3);
    expect(better.fairness).toBeGreaterThan(300);
    expect(same).toBeGreaterThan(100);
  });

  it("never beats the exact answer, and equals it on at least 9 small lists in 10", () => {
    const random = createSeededRandom("split against exact");
    let equal = 0;
    let lists = 0;
    for (let round = 0; round < 900; round += 1) {
      const { items, guests, initialCosts } = randomShoppingCase(random, { maxItems: 10, maxGuests: 6, shape: limitShapes[round % limitShapes.length] });
      const now = splitQuality(assignShoppingItems(items, guests, initialCosts), guests, initialCosts);
      const best = splitQuality(assignShoppingItemsExactly(items, guests, initialCosts), guests, initialCosts);
      const verdict = compareSplitQuality(now, best);
      // Better than the best possible would mean a broken rule or a wrong exact solver.
      expect(verdict, `list ${round}`).toBeLessThanOrEqual(0);
      lists += 1;
      equal += verdict === 0 ? 1 : 0;
    }
    expect(equal / lists).toBeGreaterThanOrEqual(0.9);
  });

  it("equals the exact answer whenever one volunteer shops alone", () => {
    const random = createSeededRandom("one volunteer");
    let lists = 0;
    for (let round = 0; round < 600; round += 1) {
      const { items, guests, initialCosts } = randomShoppingCase(random, { maxItems: 12, maxGuests: 1, shape: limitShapes[round % limitShapes.length] });
      const now = splitQuality(assignShoppingItems(items, guests, initialCosts), guests, initialCosts);
      const best = splitQuality(assignShoppingItemsExactly(items, guests, initialCosts), guests, initialCosts);
      expect({ items: now.itemsPlaced, cents: now.centsPlaced }, `list ${round}`).toEqual({ items: best.itemsPlaced, cents: best.centsPlaced });
      lists += guests[0].canBring ? 1 : 0;
    }
    expect(lists).toBeGreaterThan(400);
  });

  it("equals the exact answer for two volunteers without limits", () => {
    const random = createSeededRandom("two volunteers");
    for (let round = 0; round < 300; round += 1) {
      const made = randomShoppingCase(random, { maxItems: 12, maxGuests: 2, shape: "few-limited" });
      const guests = [volunteer("a"), volunteer("b")];
      const initialCosts: Record<string, number> = round % 2 === 0 ? {} : { a: random.int(0, 3000) };
      const now = splitQuality(assignShoppingItems(made.items, guests, initialCosts), guests, initialCosts);
      const best = splitQuality(assignShoppingItemsExactly(made.items, guests, initialCosts), guests, initialCosts);
      expect(compareSplitQuality(now, best), `list ${round}`).toBe(0);
      expect(now.itemsPlaced, `list ${round}`).toBe(made.items.filter((item) => isUsableCost(item.estimatedCostCents)).length);
    }
  });

  it("gives the same split whatever order the guests arrive in, and leaves its inputs alone", () => {
    const random = createSeededRandom("split guest order");
    for (let round = 0; round < 600; round += 1) {
      const { items, guests, initialCosts } = randomShoppingCase(random, { maxItems: 20, maxGuests: 8, shape: limitShapes[round % limitShapes.length], oddCosts: true });
      const before = structuredClone({ items, guests, initialCosts });
      const split = assignShoppingItems(items, guests, initialCosts);
      expect(assignShoppingItems(items, random.sample(guests, guests.length), initialCosts), `list ${round}`).toEqual(split);
      expect(assignShoppingItems(items, [...guests].reverse(), initialCosts), `list ${round}`).toEqual(split);
      expect({ items, guests, initialCosts }, `list ${round}`).toEqual(before);
    }
  });

  it("also ends by itself when amounts are not whole cents", () => {
    // The app only ever passes whole cents. With fractions, sums depend on the order they are added in, and
    // before payments were added up in one fixed order this list ran until the round limit: 4,000 rounds.
    const costs = [2417.13, 1525.48, 1411.96, 2473.24, 2016.65, 1208.44, 368.94, 702.3, 396.16, 1672.31, 1592.24, 997.92, 2408.64, 1881.87, 174.73, 2095.92, 2215.02, 1873.01, 1458.24, 100.26];
    const looping = assignShoppingItemsWithStats(priced(...costs), [volunteer("a"), volunteer("b"), volunteer("c", 8633.8)]);
    expect(looping.stats.stoppedEarly).toBe(false);
    expect(looping.stats.improvementRounds).toBeLessThan(100);
    expect(looping.items.every((item) => item.assignedToGuestId !== undefined)).toBe(true);

    const random = createSeededRandom("split fractions");
    for (let round = 0; round < 500; round += 1) {
      // Hundredths of a cent, thirds of a cent, or any fraction at all.
      const amount = () => (round % 3 === 0 ? random.int(1, 250000) / 100 : round % 3 === 1 ? random.int(1, 9000) / 3 : random.next() * 2500);
      const guests = Array.from({ length: random.int(1, 7) }, (_, index) => volunteer(`g${index}`, random.chance(0.5) ? undefined : amount() * random.int(1, 4)));
      const items = priced(...Array.from({ length: random.int(1, 20) }, amount));
      const { items: split, stats } = assignShoppingItemsWithStats(items, guests);
      expect(stats.stoppedEarly, `list ${round}`).toBe(false);
      for (const guest of guests) {
        // A limit can only be kept up to the rounding of the last digit here.
        expect(total(givenTo(split, guest.id)), `list ${round}`).toBeLessThanOrEqual((guest.preference.maxBudgetCents ?? Infinity) + 1e-6);
      }
      const greedy = assignShoppingItemsGreedy(items, guests);
      expect(givenTo(split, undefined).length, `list ${round}`).toBeLessThanOrEqual(givenTo(greedy, undefined).length);
    }
  });

  it("reports what the search did and always ends by itself", () => {
    const random = createSeededRandom("split stats");
    const bestStarts = new Set<string>();
    let searches = 0;
    for (let round = 0; round < 800; round += 1) {
      const { items, guests, initialCosts } = randomShoppingCase(random, { maxItems: 24, maxGuests: 8, shape: limitShapes[round % limitShapes.length] });
      const { items: split, stats } = assignShoppingItemsWithStats(items, guests, initialCosts);
      expect(split, `list ${round}`).toEqual(assignShoppingItems(items, guests, initialCosts));
      expect(stats.stoppedEarly, `list ${round}`).toBe(false);
      // Far below the limit of 1,000 rounds per starting point.
      expect(stats.improvementRounds, `list ${round}`).toBeLessThan(200);
      const somethingToAssign = guests.some((guest) => guest.canBring) && items.some((item) => isUsableCost(item.estimatedCostCents));
      expect(stats.bestStart === undefined, `list ${round}`).toBe(!somethingToAssign);
      if (stats.bestStart !== undefined) {
        bestStarts.add(stats.bestStart);
      }
      searches += stats.subsetSearches;
    }
    // Every starting point is the best one somewhere.
    expect([...bestStarts].sort()).toEqual([...startingPoints].sort());
    expect(searches).toBeGreaterThan(800);
  });
});
