import { describe, expect, it } from "vitest";
import type { Dish, GeneratedPlan } from "@/lib/domain";
import { generateMenuPlans } from "@/lib/menu-engine/generate-menu-plans";
import { menuTitle, nameInText, withDistinctTitles } from "@/lib/menu-engine/menu-titles";
import { demoGuests, demoRoom, dishCatalog, eventTypes } from "@/lib/seed-data";
import { generateCases } from "../../scripts/lib/measurement/guest-groups";

function dish(id: string): Dish {
  const match = dishCatalog.find((item) => item.id === id);
  if (!match) {
    throw new Error(`Missing test dish ${id}`);
  }
  return match;
}

const plan = (title: string, ...ids: string[]): GeneratedPlan => ({
  title,
  summary: "",
  score: 0,
  estimatedCostCents: 0,
  warnings: [],
  dishes: ids.map((id) => ({ dish: dish(id), servings: 4 }))
});
const titlesOf = (plans: GeneratedPlan[]) => plans.map((item) => item.title);

describe("naming a menu", () => {
  it("names a menu after its main dishes", () => {
    expect(menuTitle("Dinner", [dish("black-bean-chili")])).toBe("Dinner: black bean chili");
    expect(menuTitle("BBQ", [dish("grilled-lentil-patties"), dish("bbq-chicken-skewers")])).toBe(
      "BBQ: grilled lentil and potato patties + BBQ chicken skewers"
    );
  });

  it("writes dish names in lower case but keeps the capitals of an abbreviation", () => {
    expect(nameInText({ name: "BBQ chicken skewers" })).toBe("BBQ chicken skewers");
    expect(nameInText({ name: "Gluten-free pasta bake" })).toBe("gluten-free pasta bake");
    expect(nameInText({ name: "A plain name" })).toBe("a plain name");
  });

  it("calls the example table's Dinners by what is cooked", () => {
    const result = generateMenuPlans({
      room: { ...demoRoom, eventType: "DINNER", totalBudgetCents: 25000 },
      guests: demoGuests,
      dishes: dishCatalog
    });
    expect(result.kind === "success" && titlesOf(result.plans)).toEqual([
      "Dinner: tofu vegetable stir fry + chicken taco bowl",
      "Dinner: gluten-free pasta bake + beef bulgogi rice bowl",
      "Dinner: salmon rice bowl + vegetarian pasta bake"
    ]);
  });
});

describe("telling menus with the same mains apart", () => {
  const chili = "Dinner: black bean chili";

  it("adds the one dish that only this menu has, food before drinks", () => {
    expect(
      titlesOf(
        withDistinctTitles([
          plan(chili, "black-bean-chili", "steamed-rice", "roasted-vegetables", "iced-tea"),
          plan(chili, "black-bean-chili", "steamed-rice", "garlic-bread", "lemonade"),
          plan("Dinner: salmon rice bowl", "salmon-rice-bowl", "steamed-rice", "garlic-bread", "iced-tea")
        ])
      )
    ).toEqual([`${chili} with roasted vegetables`, `${chili} with garlic bread`, "Dinner: salmon rice bowl"]);
  });

  it("adds two dishes when no single one is enough, and the drink when only the drink is different", () => {
    expect(
      titlesOf(
        withDistinctTitles([
          plan(chili, "black-bean-chili", "steamed-rice", "garlic-bread"),
          plan(chili, "black-bean-chili", "steamed-rice", "roasted-vegetables"),
          plan(chili, "black-bean-chili", "garlic-bread", "roasted-vegetables")
        ])
      )
    ).toEqual([
      `${chili} with steamed rice + garlic bread`,
      `${chili} with steamed rice + roasted vegetables`,
      `${chili} with garlic bread + roasted vegetables`
    ]);
    expect(
      titlesOf(
        withDistinctTitles([
          plan(chili, "black-bean-chili", "steamed-rice", "iced-tea"),
          plan(chili, "black-bean-chili", "steamed-rice", "lemonade")
        ])
      )
    ).toEqual([`${chili} with iced tea`, `${chili} with lemonade`]);
  });

  it("leaves the title of a menu that has nothing extra, because the other one says what it adds", () => {
    expect(
      titlesOf(
        withDistinctTitles([
          plan(chili, "black-bean-chili", "steamed-rice", "iced-tea"),
          plan(chili, "black-bean-chili", "steamed-rice", "brownies", "iced-tea")
        ])
      )
    ).toEqual([chili, `${chili} with brownies`]);
  });

  it("does not touch titles that are already different", () => {
    const plans = [plan("a", "black-bean-chili"), plan("b", "salmon-rice-bowl")];
    expect(withDistinctTitles(plans)).toEqual(plans);
  });

  it.each(eventTypes)("never offers two %s menus with the same name", (eventType) => {
    let rooms = 0;
    for (const item of generateCases(eventType, 60)) {
      const result = generateMenuPlans({ room: item.room, guests: item.guests, dishes: dishCatalog });
      if (result.kind === "success") {
        rooms += 1;
        expect(new Set(titlesOf(result.plans)).size, item.id).toBe(result.plans.length);
      }
    }
    expect(rooms).toBeGreaterThan(10);
  });
});
