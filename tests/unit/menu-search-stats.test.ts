import { describe, expect, it } from "vitest";
import type { Dish, EventType, Guest } from "@/lib/domain";
import { eventFormats } from "@/lib/event-formats";
import { generateMenuPlans, generateMenuPlansWithStats } from "@/lib/menu-engine/generate-menu-plans";
import { demoGuests, demoRoom, dishCatalog, eventTypes } from "@/lib/seed-data";
import { generateCases } from "../../scripts/lib/measurement/guest-groups";
import { generateMenuPlansByTryingEverythingWithStats } from "../reference/compare-engines";

/** A guest who can eat everything, so no dish is filtered out before the search. */
const unrestrictedGuest: Guest = {
  ...demoGuests[0],
  preference: { ...demoGuests[0].preference, dietType: "OMNIVORE", allergies: [], likes: [], dislikes: [], spiceLevel: "HOT" }
};

function choose(total: number, picked: number): number {
  let result = 1;
  for (let index = 0; index < picked; index += 1) {
    result = (result * (total - index)) / (index + 1);
  }
  return picked > total ? 0 : Math.round(result);
}

function poolSize(eventType: EventType, matches: (dish: Dish) => boolean): number {
  return dishCatalog.filter((dish) => dish.supportedEventTypes.includes(eventType) && matches(dish)).length;
}

type Options = { guests?: Guest[]; dishes?: Dish[]; budget?: number };
const inputFor = (eventType: EventType, options: Options = {}) => ({
  room: { ...demoRoom, eventType, expectedGuests: 6, totalBudgetCents: options.budget },
  guests: options.guests ?? [unrestrictedGuest],
  dishes: options.dishes ?? dishCatalog
});
/** The app's engine. */
const search = (eventType: EventType, options: Options = {}) => generateMenuPlansWithStats(inputFor(eventType, options));
/** The reference in tests/reference, which builds every possible menu. */
const tryEverything = (eventType: EventType, options: Options = {}) => generateMenuPlansByTryingEverythingWithStats(inputFor(eventType, options));

describe("the try-everything reference counts every possible menu", () => {
  it("counts every Dinner combination: 1 or 2 mains, 2 sides, a drink, and a dessert or none", () => {
    const mains = poolSize("DINNER", (dish) => dish.category === "MAIN");
    const sides = poolSize("DINNER", (dish) => dish.category === "SIDE");
    const desserts = poolSize("DINNER", (dish) => dish.category === "DESSERT");
    const drinks = poolSize("DINNER", (dish) => dish.category === "DRINK");
    const expected = (mains + choose(mains, 2)) * choose(sides, 2) * drinks * (desserts + 1);
    expect(expected).toBeGreaterThan(0);
    expect(tryEverything("DINNER").stats.combinationsChecked).toBe(expected);
  });

  it("counts every Hotpot combination: 1 broth, 2 proteins, 2 vegetables, 1 staple, 2 sauces, 1 drink", () => {
    const role = (name: Dish["hotpotRole"]) => poolSize("HOTPOT", (dish) => dish.hotpotRole === name);
    const expected =
      role("BROTH") * choose(role("PROTEIN"), 2) * choose(role("VEGETABLE"), 2) * role("STAPLE") * choose(role("SAUCE"), 2) * role("DRINK");
    expect(expected).toBeGreaterThan(0);
    expect(tryEverything("HOTPOT").stats.combinationsChecked).toBe(expected);
  });

  it.each(["POTLUCK", "BBQ", "PICNIC", "BRUNCH", "OTHER"] as EventType[])(
    "counts every %s combination allowed by the format's slots",
    (eventType) => {
      const slots = eventFormats[eventType].slots!;
      const pools = slots.map((slot) =>
        dishCatalog.filter(
          (dish) =>
            dish.supportedEventTypes.includes(eventType) &&
            dish.category === slot.category &&
            (!slot.requiredTag || dish.tags.includes(slot.requiredTag))
        )
      );
      // The simple product below is only right while no dish can fill two different slots.
      expect(new Set(pools.flat()).size).toBe(pools.flat().length);
      const expected = slots.reduce((product, slot, index) => {
        let ways = 0;
        for (let size = slot.min; size <= slot.max; size += 1) {
          ways += choose(pools[index].length, size);
        }
        return product * ways;
      }, 1);
      expect(expected).toBeGreaterThan(0);
      expect(tryEverything(eventType).stats.combinationsChecked).toBe(expected);
    }
  );

  it("checks the same number of combinations whatever the budget is", () => {
    const withoutBudget = tryEverything("DINNER");
    const tinyBudget = tryEverything("DINNER", { budget: 1 });
    expect(withoutBudget.result.kind).toBe("success");
    expect(tinyBudget.result.kind).toBe("no-solution");
    expect(tinyBudget.stats.combinationsChecked).toBe(withoutBudget.stats.combinationsChecked);
  });

  it("checks fewer combinations when a guest's diet removes dishes before the search", () => {
    const vegan: Guest = { ...unrestrictedGuest, preference: { ...unrestrictedGuest.preference, dietType: "VEGAN" } };
    const restricted = tryEverything("DINNER", { guests: [vegan] }).stats.combinationsChecked;
    expect(restricted).toBeGreaterThan(0);
    expect(restricted).toBeLessThan(tryEverything("DINNER").stats.combinationsChecked);
  });
});

describe("menu search work counter", () => {
  it.each(eventTypes)("returns exactly what generateMenuPlans returns for %s", (eventType) => {
    const input = { room: { ...demoRoom, eventType, totalBudgetCents: 25000 }, guests: demoGuests, dishes: dishCatalog };
    expect(generateMenuPlansWithStats(input).result).toEqual(generateMenuPlans(input));
  });

  it.each(eventTypes)("checks fewer %s menus than trying everything does, all three searches together", (eventType) => {
    let checked = 0;
    let everything = 0;
    for (const item of generateCases(eventType, 25, 3)) {
      const input = { room: item.room, guests: item.guests, dishes: dishCatalog };
      checked += generateMenuPlansWithStats(input).stats.combinationsChecked;
      everything += generateMenuPlansByTryingEverythingWithStats(input).stats.combinationsChecked;
    }
    expect(checked).toBeLessThan(everything);
  });

  it("stops building menus that can no longer fit the budget", () => {
    const everything = tryEverything("DINNER", { budget: 1 });
    const tinyBudget = search("DINNER", { budget: 1 });
    expect(tinyBudget.result).toEqual(everything.result);
    expect(tinyBudget.result.kind).toBe("no-solution");
    expect(tinyBudget.stats.branchesCut.budget).toBeGreaterThan(0);
    expect(tinyBudget.stats.combinationsChecked).toBeLessThan(everything.stats.combinationsChecked / 100);
  });

  it("cuts nothing for the budget when the room has no budget", () => {
    expect(search("DINNER").stats.branchesCut.budget).toBe(0);
    expect(tryEverything("DINNER").stats.branchesCut.budget).toBe(0);
  });

  it("stops building menus that can no longer give every guest a safe dish", () => {
    // The demo table has a vegetarian, a gluten-free guest and others, so many mains cannot stand alone.
    const everything = tryEverything("DINNER", { guests: demoGuests });
    const covered = search("DINNER", { guests: demoGuests });
    expect(covered.result).toEqual(everything.result);
    expect(covered.stats.branchesCut.coverage).toBeGreaterThan(0);
    expect(covered.stats.combinationsChecked).toBeLessThan(everything.stats.combinationsChecked);
    expect(search("DINNER").stats.branchesCut.coverage).toBe(0);
  });

  it("skips menus that cannot rank high enough to be one of the plans shown", () => {
    const everything = tryEverything("DINNER", { guests: demoGuests, budget: 30000 });
    const bounded = search("DINNER", { guests: demoGuests, budget: 30000 });
    expect(bounded.result).toEqual(everything.result);
    expect(bounded.result.kind).toBe("success");
    expect(bounded.stats.branchesCut.score).toBeGreaterThan(0);
    expect(bounded.stats.combinationsChecked).toBeLessThan(everything.stats.combinationsChecked / 10);
  });

  it("never tries a pair of BBQ mains without a plant-based one", () => {
    // The shipped catalog has one meat main for BBQ. With a second one, exactly one pair of mains has no plant-based dish.
    const chicken = dishCatalog.find((dish) => dish.id === "bbq-chicken-skewers")!;
    const dishes = [...dishCatalog, { ...chicken, id: "bbq-chicken-thighs", name: "BBQ chicken thighs" }];
    const everything = tryEverything("BBQ", { dishes });
    const structured = search("BBQ", { dishes });
    expect(structured.result).toEqual(everything.result);
    // 10 pairs of mains, 6 pairs of sides, 2 sauces, 3 drinks; the search skips the one all-meat pair.
    expect(everything.stats.combinationsChecked).toBe(10 * 6 * 2 * 3);
    expect(structured.stats.combinationsChecked).toBeLessThanOrEqual(9 * 6 * 2 * 3);
  });

  it("starts from zero on every call and stays at zero when nothing can be combined", () => {
    const first = search("HOTPOT").stats;
    expect(search("HOTPOT").stats).toEqual(first);
    expect(search("DINNER", { dishes: dishCatalog.filter((dish) => dish.category !== "DRINK") }).stats.combinationsChecked).toBe(0);
    const unsupported = search("FESTIVAL" as EventType);
    expect(unsupported.result.kind).toBe("no-solution");
    expect(unsupported.stats.combinationsChecked).toBe(0);
  });
});
