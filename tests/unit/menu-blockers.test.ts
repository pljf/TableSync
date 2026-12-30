import { describe, expect, it } from "vitest";
import type { Dish, EventType, Guest, GuestNeed, Preference } from "@/lib/domain";
import { generateMenuPlans } from "@/lib/menu-engine/generate-menu-plans";
import { findMenuBlockers } from "@/lib/menu-engine/menu-blockers";
import { combinations } from "@/lib/menu-engine/menu-search";
import { demoGuests, demoRoom, dishCatalog, eventTypes } from "@/lib/seed-data";
import { generateCases } from "../../scripts/lib/measurement/guest-groups";
import { createSeededRandom } from "../../scripts/lib/measurement/seeded-random";

const eatsEverything = { dietType: "OMNIVORE", spiceLevel: "HOT", allergies: [] } as const;

function guest(name: string, needs: Partial<Preference> = {}): Guest {
  return {
    ...demoGuests[0],
    id: name,
    name,
    preference: { ...demoGuests[0].preference, ...eatsEverything, allergies: [], likes: [], dislikes: [], ...needs }
  };
}

const only = (ids: string[]) => dishCatalog.filter((dish) => ids.includes(dish.id));
const smallHotpot = [
  "mushroom-hotpot-broth", "tomato-hotpot-broth", "hotpot-tofu", "hotpot-beef-slices", "hotpot-chicken-slices",
  "hotpot-mushroom-platter", "hotpot-leafy-greens", "hotpot-garlic-tamari-sauce", "hotpot-ginger-sesame-sauce",
  "steamed-rice", "lemonade"
];

describe("the needs that rule out every menu", () => {
  it("names the one allergy that takes away both sauces", () => {
    const guests = [guest("Ana", { dietType: "VEGETARIAN", spiceLevel: "MILD" }), guest("Cy", { allergies: ["soy"] })];
    expect(findMenuBlockers("HOTPOT", guests, only(smallHotpot))).toEqual([
      {
        needs: [{ kind: "ALLERGY", allergy: "soy", guestNames: ["Cy"] }],
        problem: "TOO_FEW",
        part: "sauce",
        needed: 2,
        left: 0,
        available: 2
      }
    ]);
  });

  it("names every need that is enough on its own, and everyone who has it", () => {
    const guests = [
      guest("Ana", { allergies: ["soy", "mushrooms"] }),
      guest("Ben", { allergies: ["Soy "] }),
      guest("Cy", { allergies: ["peanut"], dietType: "VEGAN" })
    ];
    const blockers = findMenuBlockers("HOTPOT", guests, only(smallHotpot));
    expect(blockers.map(({ needs, part, left }) => ({ needs, part, left }))).toEqual([
      { needs: [{ kind: "ALLERGY", allergy: "soy", guestNames: ["Ana", "Ben"] }], part: "sauce", left: 0 },
      { needs: [{ kind: "ALLERGY", allergy: "mushrooms", guestNames: ["Ana"] }], part: "vegetable", left: 1 }
    ]);
  });

  it("finds needs that only rule everything out together", () => {
    // One broth has mushrooms and the other tomato: each allergy leaves one, both leave none.
    const guests = [guest("Ana", { allergies: ["tomato"] }), guest("Ben", { spiceLevel: "NONE" }), guest("Cy", { allergies: ["mushrooms"] })];
    const dishes = only([...smallHotpot, "grilled-corn"]).map((dish) =>
      dish.id === "grilled-corn" ? { ...dish, supportedEventTypes: ["HOTPOT" as const], hotpotRole: "VEGETABLE" as const } : dish
    );
    const [blocker, ...others] = findMenuBlockers("HOTPOT", guests, dishes);
    expect(others).toEqual([]);
    expect(blocker).toMatchObject({ problem: "TOO_FEW", part: "broth", left: 0, available: 2 });
    expect(blocker.needs.map((need) => need.guestNames)).toEqual([["Ana"], ["Cy"]]);
  });

  it("tells a dish that is missing from one that does not suit everyone", () => {
    const beefBroth: Dish = { ...only(["tomato-hotpot-broth"])[0], id: "beef-broth", name: "Beef broth", tags: ["beef"] };
    const dishes = [...only(smallHotpot).filter((dish) => dish.hotpotRole !== "BROTH"), beefBroth];
    expect(findMenuBlockers("HOTPOT", [guest("Ana"), guest("Ben", { dietType: "VEGETARIAN" })], dishes)).toEqual([
      {
        needs: [{ kind: "DIET", diet: "VEGETARIAN", guestNames: ["Ben"] }],
        problem: "NOT_SHARED",
        part: "broth",
        needed: 1,
        left: 0,
        available: 1
      }
    ]);

    const meatOnly = dishCatalog.filter((dish) => dish.category !== "MAIN" || dish.tags.includes("chicken"));
    expect(findMenuBlockers("DINNER", [guest("Ana"), guest("Ben", { dietType: "VEGETARIAN" })], meatOnly)).toMatchObject([
      { needs: [{ kind: "DIET", guestNames: ["Ben"] }], problem: "NOT_FOR_EVERYONE", part: "main dish" }
    ]);
  });

  it("knows that a BBQ needs a plant-based main", () => {
    const meatAndTofu = dishCatalog.filter(
      (dish) => dish.category !== "MAIN" || !dish.tags.includes("grilled") || ["bbq-chicken-skewers", "grilled-tofu-rice"].includes(dish.id)
    );
    const grilledBeef: Dish = { ...only(["bbq-chicken-skewers"])[0], id: "grilled-beef", name: "Grilled beef" };
    expect(findMenuBlockers("BBQ", [guest("Ana"), guest("Cy", { allergies: ["soy"] })], [...meatAndTofu, grilledBeef])).toMatchObject([
      { needs: [{ kind: "ALLERGY", allergy: "soy" }], problem: "TOO_FEW", part: "plant-based grilled main", needed: 1, left: 0, available: 1 }
    ]);
  });

  it("has nothing to say when a menu is possible, or when the dishes would not make one for anybody", () => {
    expect(eventTypes.flatMap((eventType) => findMenuBlockers(eventType, demoGuests, dishCatalog))).toEqual([]);
    expect(findMenuBlockers("HOTPOT", [], dishCatalog)).toEqual([]);
    const noDrinks = dishCatalog.filter((dish) => dish.category !== "DRINK");
    expect(findMenuBlockers("DINNER", [guest("Cy", { allergies: ["soy"] })], noDrinks)).toEqual([]);
  });
});

/**
 * The same questions put to the real menu search, which knows nothing of
 * blockers: guests keep only some of their needs, and it looks for a menu
 * without a budget.
 */
function hasMenu(eventType: EventType, guests: Guest[], needs: GuestNeed[], dishes: Dish[]): boolean {
  const withTheseNeeds = guests.map(({ name }) => {
    const own = needs.filter((need) => need.guestNames.includes(name));
    return guest(name, {
      allergies: own.flatMap((need) => (need.kind === "ALLERGY" ? [need.allergy] : [])),
      ...own.reduce((all, need) => (need.kind === "DIET" ? { ...all, dietType: need.diet } : all), {}),
      ...own.reduce((all, need) => (need.kind === "SPICE" ? { ...all, spiceLevel: need.spiceLevel } : all), {})
    });
  });
  const room = { ...demoRoom, eventType, totalBudgetCents: undefined };
  return generateMenuPlans({ room, guests: withTheseNeeds, dishes }).kind === "success";
}

function needsOf(guests: Guest[]): GuestNeed[] {
  return guests.flatMap(({ name, preference }): GuestNeed[] => [
    ...preference.allergies.map((allergy) => ({ kind: "ALLERGY" as const, allergy, guestNames: [name] })),
    { kind: "DIET", diet: preference.dietType, guestNames: [name] },
    { kind: "SPICE", spiceLevel: preference.spiceLevel, guestNames: [name] }
  ]);
}

describe("compared with the real menu search", () => {
  it.each(eventTypes)("gives the right needs for %s, with all dishes and with fewer", (eventType) => {
    const random = createSeededRandom(20261229);
    /** A random part of the dishes that still makes a menu for someone who eats everything. */
    const someDishes = (): Dish[] => {
      const dishes = dishCatalog.filter(() => random.chance(0.45));
      return hasMenu(eventType, [guest("Anyone")], [], dishes) ? dishes : someDishes();
    };
    let explained = 0;
    for (const [index, { id, guests }] of generateCases(eventType, 80).entries()) {
      const dishes = index % 4 === 0 ? dishCatalog : someDishes();
      const all = needsOf(guests);
      const blockers = findMenuBlockers(eventType, guests, dishes);
      if (hasMenu(eventType, guests, all, dishes)) {
        expect(blockers, id).toEqual([]);
        continue;
      }
      expect(blockers.length, id).toBeGreaterThan(0);
      explained += 1;
      for (const { needs } of blockers) {
        expect(hasMenu(eventType, guests, needs, dishes), `${id}: these needs leave no menu`).toBe(false);
        for (const need of needs) {
          const others = needs.filter((other) => other !== need);
          expect(hasMenu(eventType, guests, others, dishes), `${id}: each of them is part of the reason`).toBe(true);
        }
      }
      // No smaller set does it. Every need that does it alone is listed.
      const size = Math.min(blockers[0].needs.length, 3);
      for (let smaller = 1; smaller < size; smaller += 1) {
        expect(combinations(all, smaller).every((set) => hasMenu(eventType, guests, set, dishes)), id).toBe(true);
      }
      for (const need of all.filter((item) => !hasMenu(eventType, guests, [item], dishes))) {
        const [name] = need.guestNames;
        expect(blockers.some(({ needs }) => needs.length === 1 && needs[0].kind === need.kind && needs[0].guestNames.includes(name)), id).toBe(true);
      }
    }
    expect(explained).toBeGreaterThan(5);
  });
});
