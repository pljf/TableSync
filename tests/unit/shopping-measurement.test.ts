import { describe, expect, it } from "vitest";
import type { GeneratedShoppingItem, Guest } from "@/lib/domain";
import { demoGuests, eventTypes, ingredients } from "@/lib/seed-data";
import { assignShoppingItems } from "@/lib/shopping-engine/assign-items";
import { generateCases, workloadProfile } from "../../scripts/lib/measurement/guest-groups";
import {
  generateShoppingCases,
  shoppingWorkloadProfile,
  shoppingWorkloads,
  type MeasuredShoppingCase
} from "../../scripts/lib/shopping-measurement/cases";
import {
  measureShoppingCase,
  measureShoppingCases,
  roomCounts,
  shoppingMethods,
  summarizeShopping
} from "../../scripts/lib/shopping-measurement/measure";
import { assignShoppingItemsExactly } from "../reference/shopping-exact";
import { assignShoppingItemsGreedy } from "../reference/shopping-greedy";

function volunteer(id: string, maxBudgetCents?: number): Guest {
  return { ...demoGuests[0], id, name: id, canBring: true, preference: { ...demoGuests[0].preference, maxBudgetCents } };
}

function list(id: string, cents: number[], guests: Guest[], initialCosts: Record<string, number> = {}): MeasuredShoppingCase {
  const all = Object.values(ingredients);
  const items: GeneratedShoppingItem[] = cents.map((cost, index) => ({ ingredient: all[index], quantity: 1, unit: all[index].defaultUnit, estimatedCostCents: cost }));
  return { id, eventType: "DINNER", items, guests, initialCosts };
}

const methods = { greedy: assignShoppingItemsGreedy, "fair-split": assignShoppingItems, exact: assignShoppingItemsExactly };
const once = { repeats: 1, withExact: true, greedyFirst: true };

describe("the seeded shopping lists", () => {
  it("are the same on every call and change with the seed", () => {
    for (const workload of shoppingWorkloads) {
      const first = generateShoppingCases("DINNER", 12, workload);
      expect(generateShoppingCases("DINNER", 12, workload)).toEqual(first);
      expect(generateShoppingCases("DINNER", 12, workload, 7)).not.toEqual(first);
      // Asking for more rooms never changes the earlier lists.
      expect(generateShoppingCases("DINNER", 20, workload).cases.slice(0, first.cases.length)).toEqual(first.cases);
    }
  });

  it.each(eventTypes)("account for every seeded %s room", (eventType) => {
    for (const workload of shoppingWorkloads) {
      const set = generateShoppingCases(eventType, 30, workload);
      expect(set.rooms).toBe(30);
      expect(set.roomsWithoutPlan + set.roomsWithoutVolunteer + set.roomsWithoutGroceries + set.cases.length).toBe(30);
      expect(set.cases.length).toBeGreaterThan(5);
      for (const item of set.cases) {
        expect(item.eventType).toBe(eventType);
        expect(item.items.length, item.id).toBeGreaterThan(0);
        expect(item.guests.some((guest) => guest.canBring), item.id).toBe(true);
        // The list arrives priced and with nobody assigned.
        expect(item.items.every((entry) => entry.assignedToGuestId === undefined), item.id).toBe(true);
        expect(item.items.every((entry) => Number.isInteger(entry.estimatedCostCents) && entry.estimatedCostCents! >= 0), item.id).toBe(true);
      }
    }
  });

  it("leave out rooms without a plan, without a volunteer or without groceries, and count them", () => {
    // Sixty Potluck rooms hold all three kinds: no menu fits, nobody can bring groceries, every dish is claimed.
    const potluck = generateShoppingCases("POTLUCK", 60, "as-generated");
    expect(potluck.roomsWithoutPlan).toBeGreaterThan(0);
    expect(potluck.roomsWithoutVolunteer).toBeGreaterThan(0);
    expect(potluck.roomsWithoutGroceries).toBeGreaterThan(0);
    const counts = roomCounts([potluck, generateShoppingCases("BRUNCH", 20, "as-generated")]);
    expect(counts.rooms).toBe(80);
    expect(counts.lists).toBe(counts.rooms - counts.roomsWithoutPlan - counts.roomsWithoutVolunteer - counts.roomsWithoutGroceries);
    expect(counts.roomsWithoutGroceries).toBe(potluck.roomsWithoutGroceries);
  });

  it("keep the generator's guests in the as-generated workload", () => {
    const rooms = new Map(generateCases("BRUNCH", 20).map((room) => [room.id, room]));
    const set = generateShoppingCases("BRUNCH", 20, "as-generated");
    for (const item of set.cases) {
      expect(item.guests, item.id).toEqual(rooms.get(item.id)!.guests);
    }
    // Half of the generated guests gave no limit, so both kinds must be present.
    const everyone = set.cases.flatMap((item) => item.guests);
    expect(everyone.some((guest) => guest.preference.maxBudgetCents === undefined)).toBe(true);
    expect(everyone.some((guest) => guest.preference.maxBudgetCents !== undefined)).toBe(true);
  });

  it("give every guest a limit in the every-volunteer-limited workload, and change nothing else", () => {
    const { min, max, step } = shoppingWorkloadProfile.addedLimitCents;
    expect(shoppingWorkloadProfile.addedLimitCents).toEqual(workloadProfile.guestBudget.cents);
    const asGenerated = generateShoppingCases("PICNIC", 25, "as-generated");
    const limited = generateShoppingCases("PICNIC", 25, "every-volunteer-limited");
    expect(limited.cases.map((item) => item.id)).toEqual(asGenerated.cases.map((item) => item.id));
    let added = 0;
    limited.cases.forEach((item, index) => {
      const original = asGenerated.cases[index];
      expect(item.items, item.id).toEqual(original.items);
      expect(item.initialCosts, item.id).toEqual(original.initialCosts);
      item.guests.forEach((guest, place) => {
        const before = original.guests[place];
        const limit = guest.preference.maxBudgetCents!;
        expect(limit, guest.id).toBeGreaterThanOrEqual(min);
        expect(limit, guest.id).toBeLessThanOrEqual(max);
        expect((limit - min) % step, guest.id).toBe(0);
        if (before.preference.maxBudgetCents === undefined) {
          added += 1;
          expect({ ...guest, preference: { ...guest.preference, maxBudgetCents: undefined } }, guest.id).toEqual(before);
        } else {
          expect(guest, guest.id).toEqual(before);
        }
      });
    });
    expect(added).toBeGreaterThan(20);
  });

  it("claim about half of the dishes in Potluck rooms, the same ones in both workloads, and none elsewhere", () => {
    expect(shoppingWorkloadProfile.potluckClaimProbability).toBe(0.5);
    const potluck = generateShoppingCases("POTLUCK", 60, "as-generated");
    const limited = generateShoppingCases("POTLUCK", 60, "every-volunteer-limited");
    const withClaims = potluck.cases.filter((item) => Object.keys(item.initialCosts).length > 0);
    expect(withClaims.length).toBeGreaterThan(potluck.cases.length / 2);
    expect(potluck.cases.some((item) => Object.keys(item.initialCosts).length === 0)).toBe(true);
    for (const item of withClaims) {
      // A claimed dish costs something, and the claimant is one of the room's guests.
      for (const [guestId, cents] of Object.entries(item.initialCosts)) {
        expect(item.guests.some((guest) => guest.id === guestId), item.id).toBe(true);
        expect(cents, item.id).toBeGreaterThan(0);
      }
    }
    expect(new Map(limited.cases.map((item) => [item.id, item.initialCosts]))).toEqual(new Map(potluck.cases.map((item) => [item.id, item.initialCosts])));
    for (const eventType of eventTypes.filter((entry) => entry !== "POTLUCK")) {
      expect(generateShoppingCases(eventType, 15, "as-generated").cases.every((item) => Object.keys(item.initialCosts).length === 0), eventType).toBe(true);
    }
  });
});

describe("measuring one shopping list", () => {
  it("records what each method placed and how far it is from the fair shares", () => {
    // A $20 limit: greedy places the $18 item, the fair split and the exact solver the four $5 items.
    const measured = measureShoppingCase(list("tight", [1800, 500, 500, 500, 500], [volunteer("a", 2000)]), once);
    expect(measured).toMatchObject({ caseId: "tight", pricedItems: 5, pricedCents: 3800, volunteers: 1, volunteersWithoutLimit: 0 });
    expect(measured.greedy.quality).toMatchObject({ itemsPlaced: 1, centsPlaced: 1800 });
    expect(measured.fairSplit.quality).toMatchObject({ itemsPlaced: 4, centsPlaced: 2000 });
    expect(measured.exact?.quality).toMatchObject({ itemsPlaced: 4, centsPlaced: 2000 });
    expect(measured.greedy.shoppers).toEqual(["a", null, null, null, null]);
    expect(measured.fairSplit.shoppers).toEqual([null, "a", "a", "a", "a"]);
    expect(measured.search.bestStart).toBeDefined();
  });

  it("skips the exact solver when it is not asked for or the list is too long", () => {
    const short = list("short", [500, 400, 300], [volunteer("a"), volunteer("b")]);
    expect(measureShoppingCase(short, { ...once, withExact: false }).exact).toBeUndefined();
    const long = list("long", Array.from({ length: 17 }, (_, index) => 100 + index), [volunteer("a"), volunteer("b")]);
    const measured = measureShoppingCase(long, once);
    expect(measured.exact).toBeUndefined();
    expect(measured.fairSplit.quality.itemsPlaced).toBe(17);
  });

  it("keeps the median of the timed runs, and times the exact solver once", () => {
    // A clock that jumps 1, 2, 3, ... ms further on each reading.
    let reading = 0;
    let step = 0;
    const now = () => {
      step += 1;
      reading += step;
      return reading;
    };
    const measured = measureShoppingCase(list("timed", [500, 400], [volunteer("a")]), { repeats: 3, withExact: true, greedyFirst: true, now });
    // Greedy's three runs last 2, 4 and 6 ms; the fair split's 8, 10 and 12 ms; the exact solver's single run 14 ms.
    expect(measured.greedy.runtimeMs).toBe(4);
    expect(measured.fairSplit.runtimeMs).toBe(10);
    expect(measured.exact?.runtimeMs).toBe(14);
    // With the fair split first, the first three runs are its own.
    reading = 0;
    step = 0;
    const turned = measureShoppingCase(list("timed", [500, 400], [volunteer("a")]), { repeats: 3, withExact: false, greedyFirst: false, now });
    expect(turned.fairSplit.runtimeMs).toBe(4);
    expect(turned.greedy.runtimeMs).toBe(10);
  });

  it("stops when a method breaks a rule, changes its answer, or beats the exact solver", () => {
    const item = list("faulty", [600, 500], [volunteer("a", 700), volunteer("b", 700)]);
    const overTheLimit = () => item.items.map((entry) => ({ ...entry, assignedToGuestId: "a" }));
    expect(() => measureShoppingCase(item, once, { ...methods, "fair-split": overTheLimit })).toThrow(/fair-split broke a rule on faulty: a pays 1100 cents with a limit of 700/);

    let calls = 0;
    const undecided = () => item.items.map((entry, index) => ({ ...entry, assignedToGuestId: (index + (calls += 1)) % 4 < 2 ? "a" : "b" }));
    expect(() => measureShoppingCase(item, { ...once, repeats: 2 }, { ...methods, greedy: undecided })).toThrow(/greedy gave two different answers for the same list \(faulty\)/);

    const lazyExact = () => item.items.map((entry) => ({ ...entry, assignedToGuestId: undefined }));
    expect(() => measureShoppingCase(item, once, { ...methods, exact: lazyExact })).toThrow(/did better than the exact solver on faulty/);
  });
});

describe("the summary of many shopping lists", () => {
  const measured = [
    // More items: one $18 item against four $5 items.
    measureShoppingCase(list("more-items", [1800, 500, 500, 500, 500], [volunteer("a", 2000)]), once),
    // Same items, more cents: $11 + $3 against $8 + $7 under a $15 limit.
    measureShoppingCase(list("more-cents", [1100, 800, 700, 300], [volunteer("a", 1500)]), once),
    // Only fairer: $8 and $10 against $9 and $9.
    measureShoppingCase(list("fairer", [500, 400, 300, 300, 300], [volunteer("a"), volunteer("b")]), once),
    // The same: one item, one volunteer.
    measureShoppingCase(list("same", [700], [volunteer("a")]), once),
    // Too long for the exact solver.
    measureShoppingCase(list("long", Array.from({ length: 17 }, () => 100), [volunteer("a"), volunteer("b")]), once)
  ];
  const summary = summarizeShopping(measured);

  it("adds up what was placed", () => {
    expect(summary.results).toMatchObject({ lists: 5, pricedItems: 5 + 4 + 5 + 1 + 17, pricedCents: 3800 + 2900 + 1800 + 700 + 1700, listsWhereAVolunteerHasNoLimit: 3 });
    expect(summary.results.itemsPerList).toEqual({ mean: 6.4, median: 5, max: 17, min: 1 });
    expect(summary.results.volunteersPerList).toMatchObject({ min: 1, max: 2 });
    // Greedy: 1 + 2 + 5 + 1 + 17 items; the fair split: 4 + 2 + 5 + 1 + 17.
    expect(summary.results.greedy).toMatchObject({ itemsPlaced: 26, centsPlaced: 1800 + 1400 + 1800 + 700 + 1700, listsWithEverythingPlaced: 3 });
    expect(summary.results.fairSplit).toMatchObject({ itemsPlaced: 29, centsPlaced: 2000 + 1500 + 1800 + 700 + 1700, listsWithEverythingPlaced: 3 });
    expect(summary.results.greedy.itemsPlacedPercent).toBe(81.25);
    expect(summary.results.fairSplit.itemsPlacedPercent).toBe(90.63);
  });

  it("counts each list once, by the first level of the goal that differs", () => {
    expect(summary.results.fairSplitAgainstGreedy).toMatchObject({ moreItems: 1, sameItemsMoreCents: 1, onlyFairer: 1, same: 2, worse: 0 });
    // Where both place the same: "fairer" (greedy is $1 from fair, the fair split $0), "same" ($0 for both) and
    // "long" (seventeen $1 items can only be split $8 and $9, 50 cents from fair, for both).
    expect(summary.results.fairSplitAgainstGreedy.whereBothPlaceTheSame).toEqual({ lists: 3, greedyGapCents: 50, fairSplitGapCents: 16.67 });
  });

  it("compares with the exact answer only where the list is small enough", () => {
    const exact = summary.results.againstExact!;
    expect(exact).toMatchObject({ itemLimit: 16, listsSmallEnough: 4, listsTooLong: 1 });
    expect(exact.greedy).toMatchObject({ equal: 1, equalPercent: 25, fewerItems: 1, sameItemsFewerCents: 1, onlyLessFair: 1 });
    expect(exact.greedy.extraGapCents).toEqual({ mean: 100, median: 100, max: 100 });
    expect(exact.fairSplit).toMatchObject({ equal: 4, equalPercent: 100, fewerItems: 0, sameItemsFewerCents: 0, onlyLessFair: 0 });
    expect(exact.fairSplit.extraGapCents).toEqual({ mean: null, median: null, max: null });
    expect(exact.whereAllThreePlaceTheSame).toEqual({ lists: 2, greedyGapCents: 50, fairSplitGapCents: 0, exactGapCents: 0 });
    expect(summarizeShopping(measured.map((item) => ({ ...item, exact: undefined }))).results.againstExact).toBeNull();
  });

  it("reports the search work and keeps timing apart from results", () => {
    const search = summary.results.fairSplitSearch;
    expect(search.listsStoppedByTheRoundLimit).toBe(0);
    expect(Object.values(search.bestStartingPoint).reduce((sum, count) => sum + count, 0)).toBe(5);
    expect(search.subsetSearches.max).toBeGreaterThan(0);
    expect(Object.keys(summary)).toEqual(["results", "timing"]);
    expect(summary.timing.exact).not.toBeNull();
    expect(JSON.stringify(summary.results)).not.toMatch(/Ms"/);
  });

  it("fingerprints the answers: the same splits give the same digest, a different split another one", () => {
    const again = summarizeShopping(measured.map((item) => ({ ...item })));
    expect(again.results.greedy.outputDigest).toBe(summary.results.greedy.outputDigest);
    expect(summary.results.greedy.outputDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(summary.results.greedy.outputDigest).not.toBe(summary.results.fairSplit.outputDigest);
    const changed = measured.map((item, index) => (index === 3 ? { ...item, greedy: { ...item.greedy, shoppers: [null] } } : item));
    expect(summarizeShopping(changed).results.greedy.outputDigest).not.toBe(summary.results.greedy.outputDigest);
  });

  it("handles no lists at all", () => {
    const empty = summarizeShopping([]);
    expect(empty.results).toMatchObject({ lists: 0, pricedItems: 0, againstExact: null });
    expect(empty.results.greedy).toMatchObject({ itemsPlaced: 0, itemsPlacedPercent: null, fairnessGapCents: { mean: null, median: null, max: null } });
    expect(empty.timing).toMatchObject({ greedy: { medianMs: null, totalMs: 0 }, exact: null });
  });
});

describe("the three methods on seeded shopping lists", () => {
  it.each(shoppingWorkloads)("in the %s workload: the fair split is never worse than greedy and never beats the exact answer", (workload) => {
    // Lists of up to 13 items keep the exact solver quick here; the measuring script runs it up to its limit of 16.
    const cases = eventTypes.flatMap((eventType) => generateShoppingCases(eventType, 12, workload).cases).filter((item) => item.items.length <= 13);
    // measureShoppingCases itself stops with an error when a rule is broken or the exact solver is beaten.
    const summary = summarizeShopping(measureShoppingCases(cases, { repeats: 1, withExact: true }));
    expect(summary.results.lists).toBe(cases.length);
    expect(summary.results.fairSplitAgainstGreedy.worse).toBe(0);
    expect(summary.results.fairSplitAgainstGreedy.onlyFairer).toBeGreaterThan(10);
    const exact = summary.results.againstExact!;
    expect(exact.listsSmallEnough).toBeGreaterThan(25);
    expect(exact.fairSplit.equal).toBeGreaterThan(exact.greedy.equal);
    expect(exact.fairSplit.fewerItems).toBe(0);
    expect(summary.results.fairSplitSearch.listsStoppedByTheRoundLimit).toBe(0);
    expect(Object.keys(shoppingMethods)).toEqual(["greedy", "fair-split", "exact"]);
  });
});
