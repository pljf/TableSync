import { describe, expect, it } from "vitest";
import type { DietType, Guest, Preference, SpiceLevel } from "@/lib/domain";
import { commonAllergies } from "@/lib/common-allergies";
import { dietLabels, spiceLabels } from "@/lib/format";
import { dishMatchesAllergens, evaluateDishForGuest } from "@/lib/menu-engine/constraints";
import { generateMenuPlans } from "@/lib/menu-engine/generate-menu-plans";
import { demoGuests, demoRoom, dishCatalog, eventTypes } from "@/lib/seed-data";

const diets = Object.keys(dietLabels) as DietType[];
const spiceLimits = Object.keys(spiceLabels) as SpiceLevel[];
const listedAllergies = commonAllergies.map(({ value }) => value);

function guest(needs: Partial<Preference>): Guest {
  return {
    ...demoGuests[0],
    preference: { ...demoGuests[0].preference, dietType: "OMNIVORE", spiceLevel: "HOT", allergies: [], likes: [], dislikes: [], ...needs }
  };
}

/** Vegan, no spice, and allergic to everything the form lists. */
const strictest = guest({ dietType: "VEGAN", spiceLevel: "NONE", allergies: listedAllergies });

describe("a menu for every group", () => {
  it.each(eventTypes)("has three %s menus for the strictest guest the form allows", (eventType) => {
    const room = { ...demoRoom, eventType, totalBudgetCents: undefined };
    const result = generateMenuPlans({ room, guests: [strictest], dishes: dishCatalog });
    expect(result.kind === "success" && result.plans).toHaveLength(3);
  });

  it("means that no diet, spice limit or listed allergy can leave a group without one", () => {
    // What suits the strictest guest suits everyone else too, so a menu made of these dishes suits every group.
    const suitsTheStrictest = dishCatalog.filter((dish) => evaluateDishForGuest(dish, strictest).safe);
    for (const dish of suitsTheStrictest) {
      for (const dietType of diets) {
        for (const spiceLevel of spiceLimits) {
          expect(evaluateDishForGuest(dish, guest({ dietType, spiceLevel, allergies: listedAllergies })).safe, dish.id).toBe(true);
        }
      }
    }
  });
});

describe("every dish", () => {
  it.each(eventTypes)("that is meant for a %s can be on a menu for it", (eventType) => {
    const room = { ...demoRoom, eventType, totalBudgetCents: undefined };
    const neverServed = dishCatalog
      .filter((dish) => dish.supportedEventTypes.includes(eventType))
      .filter((dish) => {
        const result = generateMenuPlans({ room, guests: [guest({ likes: [dish.name] })], dishes: dishCatalog });
        return result.kind !== "success" || !result.plans.some((plan) => plan.dishes.some((item) => item.dish.id === dish.id));
      });
    expect(neverServed.map((dish) => dish.id)).toEqual([]);
  });
});

describe("the text of a dish", () => {
  it("names no listed allergen that the ingredients do not have, because the allergy check reads it too", () => {
    for (const dish of dishCatalog) {
      for (const allergy of listedAllergies) {
        const withoutText = { ...dish, name: "", description: "" };
        expect(dishMatchesAllergens(dish, [allergy]), `${dish.id} and ${allergy}`).toEqual(dishMatchesAllergens(withoutText, [allergy]));
      }
    }
  });
});

describe("what a vegan is served", () => {
  it("always says that it is vegan, also when only a hidden ingredient would tell", () => {
    const vegan = guest({ dietType: "VEGAN" });
    const served = dishCatalog.filter((dish) => evaluateDishForGuest(dish, vegan).safe);
    expect(served.filter((dish) => !dish.tags.includes("vegan")).map((dish) => dish.id)).toEqual([]);
    // Brownie mix needs eggs, mochi is often filled with ice cream, and kimchi is often made with fish sauce.
    for (const id of ["brownies", "mochi-dessert", "kimchi-side", "peanut-sesame-noodles"]) {
      const dish = dishCatalog.find((item) => item.id === id)!;
      expect(evaluateDishForGuest(dish, vegan)).toMatchObject({ safe: false, dietIssue: "is not marked as vegan" });
      expect(evaluateDishForGuest(dish, guest({ dietType: "VEGETARIAN" })).safe).toBe(true);
    }
  });
});
