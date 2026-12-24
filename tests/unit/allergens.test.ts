import { describe, expect, it } from "vitest";
import type { EventType } from "@/lib/domain";
import { hiddenFoods } from "@/lib/menu-engine/allergens";
import { dishMatchesAllergens, dietViolation, evaluateDishForGuest } from "@/lib/menu-engine/constraints";
import { generateMenuPlans } from "@/lib/menu-engine/generate-menu-plans";
import { demoGuests, demoRoom, dishCatalog, eventTypes, ingredients } from "@/lib/seed-data";
import { joinRoomSchema } from "@/lib/validations/forms";

function blockedBy(allergy: string): string[] {
  return dishCatalog.filter((dish) => dishMatchesAllergens(dish, [allergy]).length > 0).map((dish) => dish.id).sort();
}

function dish(id: string) {
  const match = dishCatalog.find((item) => item.id === id);
  if (!match) throw new Error(`Missing test dish ${id}`);
  return match;
}

function guestAllergicTo(...allergies: string[]) {
  return { ...demoGuests[0], preference: { ...demoGuests[0].preference, allergies, likes: [], dislikes: [] } };
}

describe("allergy matching", () => {
  it.each([
    ["milk", ["lactose", "Lactose intolerant", "dairy", "dairy-free", "cheese", "casein"]],
    ["gluten", ["celiac", "coeliac disease", "gluten free", "no gluten"]],
    ["wheat", ["bread", "flour"]],
    ["soy", ["soya", "soybeans", "soy beans", "tofu", "soy milk", "soya-milk", "soy flour"]],
    ["sesame", ["tahini", "sesame seeds"]],
    ["shellfish", ["shrimp", "prawns", "crustaceans", "crab"]],
    ["fish", ["salmon", "tuna"]],
    ["eggs", ["egg", "egg whites", "eggs free", "mayonnaise"]],
    ["peanuts", ["peanut", "peanut butter", "peanut-butter", "groundnuts"]],
    ["tree nuts", ["almonds", "almond milk", "cashews", "nuts", "nuts-free"]],
    ["chickpeas", ["chick peas", "garbanzos", "gram flour"]]
  ])("treats other names for %s the same way", (allergen, names) => {
    const expected = blockedBy(allergen);
    expect(expected.length).toBeGreaterThan(0);
    for (const name of names) expect(blockedBy(name), name).toEqual(expected);
  });

  it.each([
    ["sesame", "hummus-vegetables"],
    ["chickpeas", "hummus-vegetables"],
    ["wheat", "beef-bulgogi-rice-bowl"],
    ["eggs", "brownies"],
    ["milk", "mochi-dessert"],
    ["corn", "tortilla-chips-side"],
    ["shrimp", "kimchi-side"],
    ["cabbage", "beef-bulgogi-rice-bowl"],
    ["garlic", "chickpea-curry"],
    ["celery", "mushroom-hotpot-broth"],
    ["soy", "peanut-sesame-noodles"],
    ["strawberries", "fruit-platter"],
    ["shellfish", "chickpea-curry"],
    ["peppers", "kimchi-side"]
  ])("finds %s in %s even though its name leaves it out", (allergy, dishId) => {
    expect(blockedBy(allergy)).toContain(dishId);
  });

  it("blocks both main ingredients when a guest names hummus", () => {
    expect(blockedBy("hummus")).toEqual(expect.arrayContaining(["hummus-vegetables", "buffet-chickpea-dip", "cucumber-salad"]));
  });

  it("lists hidden foods only for ingredients in the catalog", () => {
    expect(Object.keys(hiddenFoods).filter((id) => !ingredients[id])).toEqual([]);
  });

  it("checks the ingredient behind a prepared or described food", () => {
    expect(blockedBy("tomato sauce")).toEqual(blockedBy("tomatoes"));
    expect(blockedBy("fresh apples")).toEqual(blockedBy("apple"));
    expect(blockedBy("steamed rice")).toEqual(blockedBy("rice"));
    expect(blockedBy("oyster mushrooms")).toEqual(expect.arrayContaining(blockedBy("mushrooms")));
  });

  it.each([
    ["shellfish", "salmon-rice-bowl"],
    ["fish", "shrimp-fajitas"],
    ["milk", "coconut-rice-pudding"],
    ["tree nuts", "coconut-rice-pudding"],
    ["peanuts", "chickpea-curry"],
    ["gluten", "gluten-free-pasta-bake"],
    ["wheat", "tofu-vegetable-stir-fry"],
    ["eggs", "roasted-vegetables"]
  ])("does not block a safe dish: %s and %s", (allergy, dishId) => {
    expect(blockedBy(allergy)).not.toContain(dishId);
  });

  it("reads several allergies written in one entry", () => {
    const expected = [...new Set([...blockedBy("peanuts"), ...blockedBy("shellfish")])].sort();
    for (const entry of ["peanuts and shrimp", "peanut/shellfish", "Peanuts & shellfish", "peanuts; crab"]) {
      expect(blockedBy(entry), entry).toEqual(expected);
    }
    expect(blockedBy("seafood")).toEqual([...new Set([...blockedBy("fish"), ...blockedBy("shellfish")])].sort());
  });

  it("does not lose a food when commas are missing or a list ends with \"and\"", () => {
    const together = (...allergies: string[]) => [...new Set(allergies.flatMap(blockedBy))].sort();
    expect(blockedBy("strawberry mango peanut")).toEqual(together("strawberry", "peanut"));
    expect(blockedBy("eggs beans")).toEqual(together("eggs", "beans"));
    expect(blockedBy("soy milk wheat")).toEqual(together("soy", "milk", "wheat"));
    expect(blockedBy("shrimp peppers")).toEqual(together("shrimp", "peppers"));
    const typed = joinRoomSchema.shape.allergies.parse("mushrooms, onions, and peppers");
    expect(together(...typed)).toEqual(together("mushrooms", "onions", "peppers"));
  });

  it("still matches foods outside the common allergens by name", () => {
    expect(blockedBy("mushroom allergy")).toEqual(blockedBy("mushrooms"));
    expect(blockedBy("mushrooms")).toContain("hotpot-mushroom-platter");
    expect(blockedBy("black pepper")).toEqual([]);
  });

  it.each(["none", "N/A", "no known allergies", "seasonal allergies", ""])("treats %j as no allergy", (entry) => {
    expect(blockedBy(entry)).toEqual([]);
  });

  it("names the guest's own words in the conflict", () => {
    const guest = guestAllergicTo("Lactose");
    expect(evaluateDishForGuest(dish("garlic-bread"), guest)).toMatchObject({ safe: false, allergyMatches: ["lactose"] });
    expect(dietViolation(dish("beef-bulgogi-rice-bowl"), "GLUTEN_FREE")).toBe("contains gluten");
  });

  // The tags come straight from the catalog, so this does not depend on the matching rules.
  it.each([
    ["lactose", "dairy"],
    ["celiac", "gluten"],
    ["almonds and peanuts", "nuts"],
    ["tofu", "soy"],
    ["tahini", "sesame"],
    ["prawns", "shellfish"],
    ["egg whites", "egg"]
  ])("keeps %s out of every generated menu", (allergy, tag) => {
    for (const eventType of eventTypes as EventType[]) {
      const result = generateMenuPlans({
        room: { ...demoRoom, eventType, totalBudgetCents: undefined }, guests: [guestAllergicTo(allergy)], dishes: dishCatalog
      });
      // Every Hotpot sauce contains soy and sesame, so "no safe menu" is a correct answer there.
      if (eventType !== "HOTPOT") expect(result.kind, eventType).toBe("success");
      const plans = result.kind === "success" ? result.plans : [];
      const served = plans.flatMap((plan) => plan.dishes.flatMap(({ dish: item }) => item.ingredients));
      expect(served.filter(({ ingredient }) => ingredient.tags.includes(tag)), eventType).toEqual([]);
    }
  });
});
