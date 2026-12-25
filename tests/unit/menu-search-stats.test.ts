import { describe, expect, it } from "vitest";
import type { Dish, EventType, Guest } from "@/lib/domain";
import { eventFormats } from "@/lib/event-formats";
import { generateMenuPlans, generateMenuPlansWithStats } from "@/lib/menu-engine/generate-menu-plans";
import { demoGuests, demoRoom, dishCatalog, eventTypes } from "@/lib/seed-data";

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

function search(eventType: EventType, options: { guests?: Guest[]; dishes?: Dish[]; budget?: number } = {}) {
  return generateMenuPlansWithStats({
    room: { ...demoRoom, eventType, expectedGuests: 6, totalBudgetCents: options.budget },
    guests: options.guests ?? [unrestrictedGuest],
    dishes: options.dishes ?? dishCatalog
  });
}

describe("menu search work counter", () => {
  it.each(eventTypes)("returns exactly what generateMenuPlans returns for %s", (eventType) => {
    const input = { room: { ...demoRoom, eventType, totalBudgetCents: 25000 }, guests: demoGuests, dishes: dishCatalog };
    expect(generateMenuPlansWithStats(input).result).toEqual(generateMenuPlans(input));
  });

  it("counts every Dinner combination: 1 or 2 mains, 2 sides, a drink, and a dessert or none", () => {
    const mains = poolSize("DINNER", (dish) => dish.category === "MAIN");
    const sides = poolSize("DINNER", (dish) => dish.category === "SIDE");
    const desserts = poolSize("DINNER", (dish) => dish.category === "DESSERT");
    const drinks = poolSize("DINNER", (dish) => dish.category === "DRINK");
    const expected = (mains + choose(mains, 2)) * choose(sides, 2) * drinks * (desserts + 1);
    expect(expected).toBeGreaterThan(0);
    expect(search("DINNER").stats.combinationsChecked).toBe(expected);
  });

  it("counts every Hotpot combination: 1 broth, 2 proteins, 2 vegetables, 1 staple, 2 sauces, 1 drink", () => {
    const role = (name: Dish["hotpotRole"]) => poolSize("HOTPOT", (dish) => dish.hotpotRole === name);
    const expected =
      role("BROTH") * choose(role("PROTEIN"), 2) * choose(role("VEGETABLE"), 2) * role("STAPLE") * choose(role("SAUCE"), 2) * role("DRINK");
    expect(expected).toBeGreaterThan(0);
    expect(search("HOTPOT").stats.combinationsChecked).toBe(expected);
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
      expect(search(eventType).stats.combinationsChecked).toBe(expected);
    }
  );

  it("checks the same number of combinations whatever the budget is", () => {
    const withoutBudget = search("DINNER");
    const tinyBudget = search("DINNER", { budget: 1 });
    expect(withoutBudget.result.kind).toBe("success");
    expect(tinyBudget.result.kind).toBe("no-solution");
    expect(tinyBudget.stats.combinationsChecked).toBe(withoutBudget.stats.combinationsChecked);
  });

  it("checks fewer combinations when a guest's diet removes dishes before the search", () => {
    const vegan: Guest = { ...unrestrictedGuest, preference: { ...unrestrictedGuest.preference, dietType: "VEGAN" } };
    const restricted = search("DINNER", { guests: [vegan] }).stats.combinationsChecked;
    expect(restricted).toBeGreaterThan(0);
    expect(restricted).toBeLessThan(search("DINNER").stats.combinationsChecked);
  });

  it("starts from zero on every call and stays at zero when nothing can be combined", () => {
    const first = search("HOTPOT").stats.combinationsChecked;
    expect(search("HOTPOT").stats.combinationsChecked).toBe(first);
    expect(search("DINNER", { dishes: dishCatalog.filter((dish) => dish.category !== "DRINK") }).stats.combinationsChecked).toBe(0);
    const unsupported = search("FESTIVAL" as EventType);
    expect(unsupported.result.kind).toBe("no-solution");
    expect(unsupported.stats.combinationsChecked).toBe(0);
  });
});
