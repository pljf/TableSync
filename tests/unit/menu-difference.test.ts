import { describe, expect, it } from "vitest";
import { DIVERSITY_WINDOW_POINTS, differenceSteps } from "@/lib/menu-engine/menu-difference";
import { dishCatalog } from "@/lib/seed-data";
import { createSeededRandom } from "../../scripts/lib/measurement/seeded-random";

const [noSharedMain, aNewMain, otherMains, anotherMeal, anyOtherMenu] = differenceSteps;
const offered = (...menus: string[][]) => menus.map((menu) => new Set(menu));

/** The ids of the catalog dishes a step looks at. */
const looksAt = (step: (typeof differenceSteps)[number]) =>
  new Set(dishCatalog.filter(step.looksAt).map((dish) => dish.id));

describe("the steps from the biggest difference to the smallest", () => {
  it("first asks for a menu with no main dish of the menus already offered", () => {
    const seen = offered(["tacos", "pasta"], ["curry"]);
    expect(noSharedMain.isDifferentEnough(["stew", "soup"], seen)).toBe(true);
    expect(noSharedMain.isDifferentEnough(["stew", "curry"], seen)).toBe(false);
    expect(noSharedMain.isDifferentEnough(["tacos"], seen)).toBe(false);
  });

  it("then for at least one main dish that none of them has", () => {
    const seen = offered(["tacos", "pasta"], ["curry"]);
    expect(aNewMain.isDifferentEnough(["stew", "curry"], seen)).toBe(true);
    // Both mains were offered before, only not together.
    expect(aNewMain.isDifferentEnough(["tacos", "curry"], seen)).toBe(false);
  });

  it("then for main dishes that no single menu has exactly like that", () => {
    const seen = offered(["tacos", "pasta"], ["curry"]);
    expect(otherMains.isDifferentEnough(["tacos", "curry"], seen)).toBe(true);
    expect(otherMains.isDifferentEnough(["tacos"], seen)).toBe(true);
    expect(otherMains.isDifferentEnough(["pasta", "tacos"], seen)).toBe(false);
    expect(otherMains.isDifferentEnough(["curry"], seen)).toBe(false);
  });

  it("then for another side or dessert, and last for any menu that is not the very same", () => {
    const seen = offered(["tacos", "salad", "cake"]);
    for (const step of [anotherMeal, anyOtherMenu]) {
      expect(step.isDifferentEnough(["tacos", "bread", "cake"], seen)).toBe(true);
      expect(step.isDifferentEnough(["tacos", "salad"], seen)).toBe(true);
      expect(step.isDifferentEnough(["cake", "tacos", "salad"], seen)).toBe(false);
    }
  });

  it("never calls a menu without a main dish a completely different meal", () => {
    expect(noSharedMain.isDifferentEnough([], offered([]))).toBe(false);
    expect(aNewMain.isDifferentEnough([], offered([]))).toBe(false);
    expect(otherMains.isDifferentEnough([], offered([]))).toBe(false);
  });

  it("asks for a little less at every step: what passes one step passes all later ones", () => {
    for (let seed = 0; seed < 500; seed += 1) {
      const random = createSeededRandom(`difference-${seed}`);
      const menu = () => random.sample(["m1", "m2", "m3", "m4", "s1", "s2", "k1", "k2"], random.int(1, 5));
      const candidate = menu();
      const others = Array.from({ length: random.int(1, 2) }, menu);
      const passes = [
        { step: noSharedMain, counts: /^m/ },
        { step: aNewMain, counts: /^m/ },
        { step: otherMains, counts: /^m/ },
        { step: anotherMeal, counts: /^[ms]/ },
        { step: anyOtherMenu, counts: /./ }
      ].map(({ step, counts }) =>
        step.isDifferentEnough(
          candidate.filter((id) => counts.test(id)),
          offered(...others.map((other) => other.filter((id) => counts.test(id))))
        )
      );
      const first = passes.indexOf(true);
      if (first !== -1) {
        expect(passes.slice(first), `seed ${seed}: ${candidate} against ${others.join(" / ")}`).not.toContain(false);
      }
    }
  });
});

describe("what the steps look at", () => {
  it("compares main dishes first, and a Hotpot's broth and proteins count as its mains", () => {
    const mains = looksAt(noSharedMain);
    expect(mains).toEqual(new Set(dishCatalog.filter((dish) => dish.category === "MAIN").map((dish) => dish.id)));
    expect(looksAt(aNewMain)).toEqual(mains);
    expect(looksAt(otherMains)).toEqual(mains);
    expect(mains).toContain("tomato-hotpot-broth");
    expect(mains).toContain("hotpot-tofu");
  });

  it("does not call a menu another meal because of its drink, its BBQ sauce or its dipping sauces", () => {
    const meal = looksAt(anotherMeal);
    expect(meal).toContain("steamed-rice");
    expect(meal).toContain("coconut-rice-pudding");
    expect(meal).toContain("buffet-tomato-skewers");
    for (const id of ["iced-tea", "bbq-lemon-herb-sauce", "hotpot-ginger-sesame-sauce"]) {
      expect(dishCatalog.some((dish) => dish.id === id)).toBe(true);
      expect(meal).not.toContain(id);
    }
    expect(looksAt(anyOtherMenu).size).toBe(dishCatalog.length);
  });

  it("lets a different meal cost the least satisfied guest at most two points, and only the last step costs more", () => {
    expect(DIVERSITY_WINDOW_POINTS).toBe(2);
    expect(differenceSteps.map((step) => step.keepsToWindow)).toEqual([true, true, true, true, false]);
  });
});
