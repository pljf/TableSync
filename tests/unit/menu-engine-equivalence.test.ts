import { describe, expect, it } from "vitest";
import type { EventType, Guest } from "@/lib/domain";
import { demoGuests, dishCatalog, eventTypes } from "@/lib/seed-data";
import { generateCases } from "../../scripts/lib/measurement/guest-groups";
import { expectSameAnswer, generateMenuPlansByTryingEverything, newTally } from "../reference/compare-engines";

/**
 * The engine must return exactly the same answer with its branch-and-bound
 * search as with the try-everything search in tests/reference, which builds
 * every menu and ranks each one from scratch. Both rank menus the same way, by
 * the least satisfied guest first. These tests use the real catalog; the larger
 * and trickier catalogs are in menu-engine-equivalence-catalogs.test.ts.
 *
 * Trying everything is slowest on Dinner, which has by far the most
 * combinations, so Dinner gets fewer rooms than the other formats.
 */
const rooms = (eventType: EventType, usual: number, forDinner: number) => (eventType === "DINNER" ? forDinner : usual);

describe("the menu engine returns exactly what trying every combination returns", () => {
  it.each(eventTypes)("for seeded %s rooms, with and without a possible menu", (eventType) => {
    const tally = newTally();
    for (const item of generateCases(eventType, rooms(eventType, 60, 40))) {
      expectSameAnswer({ room: item.room, guests: item.guests, dishes: dishCatalog }, item.id, tally);
    }
    expect(tally.plans).toBeGreaterThan(0);
    expect(tally.noSolution).toBeGreaterThan(0);
  });

  it.each(eventTypes)("for %s budgets one cent under, exactly at and above the cheapest possible menu", (eventType) => {
    const tally = newTally();
    for (const item of generateCases(eventType, rooms(eventType, 8, 4), 99)) {
      const input = { room: item.room, guests: item.guests, dishes: dishCatalog };
      // With a one-cent budget the reference reports the cheapest complete menu, if any menu exists at all.
      const cheapest = generateMenuPlansByTryingEverything({ ...input, room: { ...item.room, totalBudgetCents: 1 } });
      const cheapestCost = cheapest.kind === "no-solution" ? cheapest.report.closestOverBudgetPlan?.estimatedCostCents : undefined;
      if (cheapestCost === undefined) {
        expectSameAnswer({ ...input, room: { ...item.room, totalBudgetCents: 1 } }, `${item.id} with a 1 cent budget`, tally);
        continue;
      }
      for (const budget of [1, cheapestCost - 1, cheapestCost, cheapestCost + 1, cheapestCost + 500, cheapestCost * 3]) {
        const answer = expectSameAnswer({ ...input, room: { ...item.room, totalBudgetCents: budget } }, `${item.id} with budget ${budget}`, tally);
        expect(answer.kind, `${item.id} with budget ${budget}`).toBe(budget >= cheapestCost ? "success" : "no-solution");
      }
    }
    expect(tally.plans).toBeGreaterThan(0);
    expect(tally.noSolution).toBeGreaterThan(0);
  });

  it.each(eventTypes)("for %s rooms without any budget", (eventType) => {
    for (const item of generateCases(eventType, rooms(eventType, 12, 6), 5)) {
      expectSameAnswer({ room: { ...item.room, totalBudgetCents: undefined }, guests: item.guests, dishes: dishCatalog }, `${item.id} without a budget`);
    }
  });

  it.each(eventTypes)("for %s rooms whose guests and dishes arrive in another order", (eventType) => {
    for (const item of generateCases(eventType, rooms(eventType, 8, 5), 11)) {
      expectSameAnswer(
        { room: item.room, guests: [...item.guests].reverse(), dishes: [...dishCatalog].reverse() },
        `${item.id} reversed`
      );
    }
  });

  it.each(eventTypes)("for unusual %s groups: nobody, one person, the demo table, and many identical guests", (eventType: EventType) => {
    const room = { ...generateCases(eventType, 1)[0].room, totalBudgetCents: 30000, expectedGuests: 6 };
    const clones = (guest: Guest, count: number) =>
      Array.from({ length: count }, (_, index) => ({ ...guest, id: `${guest.id}-${index}`, name: `${guest.name} ${index}` }));
    const groups: Array<[string, Guest[]]> = [
      ["no guests", []],
      ["one guest", [demoGuests[1]]],
      ["the demo guests", demoGuests],
      ["forty identical guests", clones(demoGuests[0], 40)],
      ["thirty-five mixed guests", demoGuests.flatMap((guest) => clones(guest, 6)).slice(0, 35)]
    ];
    for (const [label, guests] of groups) {
      expectSameAnswer({ room, guests, dishes: dishCatalog }, `${eventType} with ${label}`);
      expectSameAnswer({ room: { ...room, expectedGuests: 2, totalBudgetCents: 6000 }, guests, dishes: dishCatalog }, `${eventType} with ${label}, small budget`);
    }
  });
});
