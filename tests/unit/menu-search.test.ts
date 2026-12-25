import { describe, expect, it } from "vitest";
import type { Dish, Guest } from "@/lib/domain";
import {
  combinations,
  inSearchOrder,
  scaledCost,
  searchMenus,
  type MenuSearch,
  type MenuSearchProblem,
  type MenuSlot
} from "@/lib/menu-engine/menu-search";
import { selectPlansToShow, type RankedCandidate } from "@/lib/menu-engine/plan-ranking";
import { createSearchStats } from "@/lib/menu-engine/search-stats";
import { demoGuests } from "@/lib/seed-data";
import { createSeededRandom } from "../../scripts/lib/measurement/seeded-random";
import { searchMenusExhaustively } from "../reference/exhaustive-search";

function dishOf(id: string, category: Dish["category"], estimatedCostCents = 1000): Dish {
  return {
    id,
    name: id,
    category,
    cuisine: "Test",
    baseServings: 4,
    estimatedCostCents,
    prepTimeMinutes: 10,
    spiceLevel: "NONE",
    spiceAdjustable: false,
    supportedEventTypes: ["DINNER"],
    tags: [],
    ingredients: []
  };
}

function guestsNamed(...ids: string[]): Guest[] {
  return ids.map((id) => ({ ...demoGuests[0], id, name: id }));
}

/** A slot whose course is the category of its dishes, each dish served four times. */
const slotOf = (pool: Dish[], min: number, max: number, extra: Partial<MenuSlot> = {}): MenuSlot => ({
  pool,
  min,
  max,
  course: pool[0]?.category ?? "EMPTY",
  servings: (choice) => choice.map(() => 4),
  ...extra
});

type Facts = {
  guests?: Guest[];
  /** Points per guest for a dish, in guest order. A dish not listed is "fine" (4) for everyone. */
  points?: Record<string, number[]>;
  budgetCents?: number;
  skipDishesAlreadyChosen?: boolean;
};

/** A guest can safely eat a dish exactly when they give it more than 0 points. */
function problemOf(slots: MenuSlot[], facts: Facts = {}): MenuSearchProblem {
  const guests = facts.guests ?? guestsNamed("ann", "bo");
  const pointsOf = (dish: Dish) => facts.points?.[dish.id] ?? guests.map(() => 4);
  return {
    slots,
    guests,
    dishPoints: pointsOf,
    safeGuestIds: (dish) => guests.filter((_, index) => pointsOf(dish)[index] > 0).map((guest) => guest.id),
    coverageGroups: [(dish) => dish.category === "MAIN", (dish) => dish.category === "SIDE"],
    budgetCents: facts.budgetCents ?? Number.POSITIVE_INFINITY,
    skipDishesAlreadyChosen: facts.skipDishesAlreadyChosen,
    buildCandidate: (selection, details) => ({
      key: details.key,
      title: selection.flat().map((dish) => dish.id).join(" "),
      summary: "",
      score: details.score,
      rank: details.rank,
      estimatedCostCents: details.estimatedCostCents,
      warnings: [],
      dishes: selection.flat().map((dish, index) => ({ dish, servings: details.servings.flat()[index] }))
    })
  };
}

const runWith = (search: MenuSearch, problem: MenuSearchProblem) => {
  const stats = createSearchStats();
  return { ...search(problem, stats), stats };
};
const run = (problem: MenuSearchProblem) => runWith(searchMenus, problem);
const everything = (problem: MenuSearchProblem) => runWith(searchMenusExhaustively, problem);
const titles = (candidates: RankedCandidate[]) => candidates.map((candidate) => candidate.title);
const picked = (candidates: RankedCandidate[]) => selectPlansToShow(candidates).map((plan) => plan.title);

const m1 = dishOf("m1", "MAIN", 2000);
const m2 = dishOf("m2", "MAIN", 2400);
const m3 = dishOf("m3", "MAIN", 2800);
const s1 = dishOf("s1", "SIDE", 600);
const s2 = dishOf("s2", "SIDE", 800);
const s3 = dishOf("s3", "SIDE", 900);
const d1 = dishOf("d1", "DESSERT", 900);
const k1 = dishOf("k1", "DRINK", 300);
const k2 = dishOf("k2", "DRINK", 400);

describe("helpers shared by the search", () => {
  it("lists every way to take some items, in list order", () => {
    expect(combinations(["a", "b", "c"], 2)).toEqual([["a", "b"], ["a", "c"], ["b", "c"]]);
    expect(combinations(["a", "b"], 0)).toEqual([[]]);
    expect(combinations(["a"], 2)).toEqual([]);
  });

  it("scales a dish's price to the servings and rounds to whole cents", () => {
    expect(scaledCost(dishOf("x", "MAIN", 1000), 6)).toBe(1500);
    expect(scaledCost(dishOf("x", "MAIN", 1001), 5)).toBe(1251);
  });

  it("tries the dishes the group rates highest first, then by id, whatever order they come in", () => {
    const points: Record<string, number[]> = { m1: [4, 4], m2: [6, 4], m3: [4, 4] };
    const pointsOf = (dish: Dish) => points[dish.id];
    expect(inSearchOrder([m3, m1, m2], pointsOf).map((dish) => dish.id)).toEqual(["m2", "m1", "m3"]);
    expect(inSearchOrder([m1, m2, m3], pointsOf).map((dish) => dish.id)).toEqual(["m2", "m1", "m3"]);
  });
});

describe("how the search ranks a menu", () => {
  it("gives each guest their best dish in every course, and counts a course with nothing for them as 0", () => {
    // Ann: mains 6 and 2 -> 6, sides 4 and 4 -> 4, dessert 0. Bo: mains 0 and 4 -> 4, sides 4, dessert 6.
    const problem = problemOf([slotOf([m1, m2], 2, 2), slotOf([s1, s2], 2, 2), slotOf([d1], 1, 1)], {
      points: { m1: [6, 0], m2: [2, 4], d1: [0, 6] }
    });
    const [menu] = run(problem).candidates;
    expect(menu.rank).toEqual({
      lowestPoints: 10,
      totalPoints: 10 + 14,
      // Every dish and guest from "fine" as zero: m1 +2 -4, m2 -2 +0, d1 -4 +2.
      tableAppeal: -6,
      costCents: 2000 + 2400 + 600 + 800 + 900
    });
  });

  it("counts a course that is not served as 0 for everyone, so an optional dish someone can eat always helps", () => {
    const problem = problemOf([slotOf([m1], 1, 1), slotOf([s1, s2], 2, 2), slotOf([d1], 0, 1)], { points: { d1: [4, 0] } });
    const menus = run(problem).candidates;
    expect(titles(menus)).toEqual(["m1 s1 s2", "m1 s1 s2 d1"]);
    expect(menus.map((menu) => menu.rank.lowestPoints)).toEqual([8, 8]);
    expect(menus.map((menu) => menu.rank.totalPoints)).toEqual([16, 20]);
    expect(picked(menus)[0]).toBe("m1 s1 s2 d1");
  });

  it("counts two slots of the same course as one course: each guest's best dish across both", () => {
    const savory = dishOf("savory", "SIDE", 500);
    const fruit = dishOf("fruit", "SIDE", 500);
    const problem = problemOf([slotOf([m1], 1, 1), slotOf([savory], 1, 1), slotOf([fruit], 1, 1)], {
      points: { savory: [6, 2], fruit: [0, 4] }
    });
    const [menu] = run(problem).candidates;
    // Sides: Ann 6 (savory), Bo 4 (fruit). Mains 4 each.
    expect(menu.rank.lowestPoints).toBe(8);
    expect(menu.rank.totalPoints).toBe(10 + 8);
  });

  it("stores a score that sorts like the ranking: least satisfied guest first, then the average", () => {
    const problem = problemOf([slotOf([m1], 1, 1), slotOf([s1, s2], 2, 2)], { points: { m1: [6, 2] } });
    const [menu] = run(problem).candidates;
    // Two courses, so 12 points is 100%. Ann 10, Bo 6: lowest 50.0%, average 66.7%.
    expect(menu.score).toBe(500 * 1000 + 667);
  });

  it("puts the least satisfied guest before everything else", () => {
    // m1 is loved by Ann and disliked by Bo; m2 is fine for both. m1 has the higher total but the lower minimum.
    const problem = problemOf([slotOf([m1, m2], 1, 1), slotOf([s1, s2], 2, 2)], { points: { m1: [6, 3] } });
    expect(picked(run(problem).candidates)).toEqual(["m2 s1 s2", "m1 s1 s2"]);
  });

  it("then prefers more points for all guests together, then the more appealing table, then the lower price", () => {
    const byTotal = problemOf([slotOf([m1, m2], 1, 1), slotOf([s1, s2], 2, 2)], { points: { m2: [4, 6] } });
    expect(picked(run(byTotal).candidates)[0]).toBe("m2 s1 s2");

    // Both pairs of sides give everyone 4, but s3 is a side Bo cannot eat: the table is less appealing with it.
    const byAppeal = problemOf([slotOf([m1], 1, 1), slotOf([s1, s2, s3], 2, 2)], { points: { s3: [4, 0] } });
    expect(picked(run(byAppeal).candidates)[0]).toBe("m1 s1 s2");

    const byPrice = problemOf([slotOf([m2, m1], 1, 1), slotOf([s1, s2], 2, 2)]);
    expect(picked(run(byPrice).candidates)[0]).toBe("m1 s1 s2");
  });

  it("settles a complete tie in favour of the menu met first, which does not depend on the order of the catalog", () => {
    const twin = { ...m1, id: "m0" };
    const forwards = problemOf([slotOf([twin, m1], 1, 1), slotOf([s1, s2], 2, 2)]);
    const backwards = problemOf([slotOf([m1, twin], 1, 1), slotOf([s2, s1], 2, 2)]);
    expect(picked(run(forwards).candidates)).toEqual(["m0 s1 s2", "m1 s1 s2"]);
    expect(picked(run(backwards).candidates)).toEqual(["m0 s1 s2", "m1 s1 s2"]);
  });
});

describe("menu search", () => {
  it("skips menus that cannot rank high enough to be picked", () => {
    const mains = [1, 2, 3, 4, 5, 6].map((n) => dishOf(`main${n}`, "MAIN", 2000));
    const sides = [1, 2, 3, 4].map((n) => dishOf(`side${n}`, "SIDE", 500));
    const drinks = [1, 2, 3].map((n) => dishOf(`drink${n}`, "DRINK", 300));
    // Only main1 is liked. Menus without it lose two points for both guests.
    const problem = problemOf([slotOf(mains, 1, 1), slotOf(sides, 2, 2), slotOf(drinks, 1, 1)], {
      points: { main1: [6, 6], main2: [3, 3], main3: [3, 3], main4: [3, 3], main5: [3, 3], main6: [3, 3] }
    });
    const fast = run(problem);
    const slow = everything(problem);
    expect(slow.stats.combinationsChecked).toBe(6 * 6 * 3);
    expect(fast.stats.combinationsChecked).toBeLessThan(slow.stats.combinationsChecked);
    expect(fast.stats.branchesCut.score).toBeGreaterThan(0);
    expect(picked(fast.candidates)).toEqual(picked(slow.candidates));
  });

  it("does not visit equal menus one by one: copies of the same dishes are cut as soon as three families are known", () => {
    // Ten identical mains, ten identical sides, ten identical drinks: 10 x 45 x 10 = 4,500 menus that all tie.
    const mains = Array.from({ length: 10 }, (_, n) => dishOf(`main${n}`, "MAIN", 2000));
    const sides = Array.from({ length: 10 }, (_, n) => dishOf(`side${n}`, "SIDE", 500));
    const drinks = Array.from({ length: 10 }, (_, n) => dishOf(`drink${n}`, "DRINK", 300));
    const problem = problemOf([slotOf(mains, 1, 1), slotOf(sides, 2, 2), slotOf(drinks, 1, 1)]);
    const fast = run(problem);
    const slow = everything(problem);
    expect(slow.stats.combinationsChecked).toBe(4500);
    expect(fast.stats.combinationsChecked).toBeLessThan(50);
    expect(picked(fast.candidates)).toEqual(picked(slow.candidates));
    expect(picked(fast.candidates)).toEqual(["main0 side0 side1 drink0", "main0 side0 side2 drink0", "main0 side0 side3 drink0"]);
  });

  it("keeps at most six menus however many there are", () => {
    const mains = Array.from({ length: 8 }, (_, n) => dishOf(`main${n}`, "MAIN", 2000 + n));
    const sides = Array.from({ length: 6 }, (_, n) => dishOf(`side${n}`, "SIDE", 500 + n));
    const problem = problemOf([slotOf(mains, 1, 2), slotOf(sides, 2, 2), slotOf([k1, k2], 1, 1)]);
    expect(run(problem).candidates.length).toBeLessThanOrEqual(6);
  });

  it("offers a different kind of menu only while the least satisfied guest loses at most two points", () => {
    const within = problemOf([slotOf([m1, m2], 1, 1), slotOf([s1, s2], 2, 2), slotOf([k1, k2], 1, 1)], { points: { m2: [4, 2] } });
    // m2 costs Bo two points: still offered as an alternative before the drink-only variant of the best menu.
    expect(picked(run(within).candidates)).toEqual(["m1 s1 s2 k1", "m2 s1 s2 k1", "m1 s1 s2 k2"]);

    const outside = problemOf([slotOf([m1, m2], 1, 1), slotOf([s1, s2], 2, 2), slotOf([k1, k2], 1, 1)], { points: { m2: [4, 1] } });
    // Three points is too much: the best menu's drink variant comes first, the other kind of menu only fills the list.
    expect(picked(run(outside).candidates)).toEqual(["m1 s1 s2 k1", "m1 s1 s2 k2", "m2 s1 s2 k1"]);
  });

  it("takes servings from each slot and adds up the scaled prices", () => {
    const problem = problemOf([
      slotOf([m1], 1, 1, { servings: (choice) => choice.map(() => 6) }),
      slotOf([s1, s2], 2, 2)
    ]);
    const [menu] = run(problem).candidates;
    expect(menu.estimatedCostCents).toBe(3000 + 600 + 800);
    expect(menu.dishes.map((item) => item.servings)).toEqual([6, 4, 4]);
    expect(menu.key).toBe("m1|s1|s2");
  });

  it("only keeps menus that give every guest a safe dish from each coverage group", () => {
    const problem = problemOf([slotOf([m1, m2], 1, 2), slotOf([s1, s2], 2, 2)], { points: { m1: [4, 0], m2: [0, 4] } });
    expect(titles(run(problem).candidates)).toEqual(["m1 m2 s1 s2"]);
  });

  it("drops a branch as soon as the slots still to come cannot cover a guest", () => {
    const problem = problemOf([slotOf([m1, m2], 1, 1), slotOf([s1, s2, s3], 2, 2), slotOf([k1, k2], 1, 1)], {
      points: { m1: [4, 0] }
    });
    const result = run(problem);
    // m1 alone leaves Bo without a main, and no later slot holds a main: 3 x 2 menus are never built.
    expect(result.stats.branchesCut.coverage).toBe(1);
    expect(everything(problem).stats.combinationsChecked).toBe(2 * 3 * 2);
    expect(result.stats.combinationsChecked).toBeLessThanOrEqual(3 * 2);
    expect(picked(result.candidates)).toEqual(picked(everything(problem).candidates));
  });

  it("drops choices that break a slot's own structure rule, without building their menus", () => {
    const problem = problemOf([
      slotOf([m1, m2, m3], 2, 2, { accepts: (choice) => choice.some((dish) => dish.id === "m3") }),
      slotOf([s1, s2], 2, 2)
    ]);
    const result = run(problem);
    expect(titles(result.candidates).sort()).toEqual(["m1 m3 s1 s2", "m2 m3 s1 s2"]);
    expect(result.stats.combinationsChecked).toBe(2);
    expect(everything(problem).stats.combinationsChecked).toBe(3);
  });

  it("keeps menus within the budget, including one that costs exactly the budget", () => {
    const problem = problemOf([slotOf([m1, m2], 1, 1), slotOf([s1, s2], 2, 2)], { budgetCents: 2000 + 600 + 800 });
    const result = run(problem);
    expect(titles(result.candidates)).toEqual(["m1 s1 s2"]);
    expect(result.stats.branchesCut.budget).toBe(1);
    expect(result.closestOverBudget).toBeUndefined();
  });

  it("reports the cheapest covering menu when nothing fits the budget", () => {
    const problem = problemOf([slotOf([m1, m2], 1, 2), slotOf([s1, s2, s3], 2, 2)], { budgetCents: 100 });
    const result = run(problem);
    expect(result.candidates).toEqual([]);
    expect(result.closestOverBudget?.title).toBe("m1 s1 s2");
    expect(result.closestOverBudget?.estimatedCostCents).toBe(3400);
    expect(result.closestOverBudget).toEqual(everything(problem).closestOverBudget);
  });

  it("breaks a tie for the cheapest menu by the better rank, then by the menu met first", () => {
    const same = { ...m1, id: "m9" };
    const liked = problemOf([slotOf([m1, same], 1, 1), slotOf([s1, s2], 2, 2)], { budgetCents: 100, points: { m9: [6, 4] } });
    expect(run(liked).closestOverBudget?.title).toBe("m9 s1 s2");
    const equal = problemOf([slotOf([same, m1], 1, 1), slotOf([s1, s2], 2, 2)], { budgetCents: 100 });
    expect(run(equal).closestOverBudget?.title).toBe("m1 s1 s2");
  });

  it("reports nothing over budget when the room has no budget or no menu covers everyone", () => {
    expect(run(problemOf([slotOf([m1], 1, 1), slotOf([s1, s2], 2, 2)])).closestOverBudget).toBeUndefined();
    const uncovered = problemOf([slotOf([m1], 1, 1), slotOf([s1, s2], 2, 2)], { budgetCents: 100, points: { m1: [4, 0] } });
    expect(run(uncovered).closestOverBudget).toBeUndefined();
  });

  it("does not serve a dish twice when it sits in two pools, if asked not to", () => {
    const savory = slotOf([s1, s2], 1, 1);
    const fruit = slotOf([s2, s3], 1, 1);
    const problem = problemOf([slotOf([m1], 1, 1), savory, fruit], { skipDishesAlreadyChosen: true });
    expect(titles(run(problem).candidates).sort()).toEqual(["m1 s1 s2", "m1 s1 s3", "m1 s2 s3"]);
  });

  it("handles more guests than fit in one machine word, and no guests at all", () => {
    const crowd = guestsNamed(...Array.from({ length: 40 }, (_, n) => `guest${n}`));
    const lastOnly = crowd.map((_, index) => (index === 39 ? 4 : 0));
    const allButLast = crowd.map((_, index) => (index === 39 ? 0 : 4));
    const problem = problemOf([slotOf([m1, m2], 1, 2), slotOf([s1, s2], 2, 2)], { guests: crowd, points: { m1: allButLast, m2: lastOnly } });
    expect(titles(run(problem).candidates)).toEqual(["m1 m2 s1 s2"]);

    const nobody = run(problemOf([slotOf([m2, m1], 1, 1), slotOf([s1, s2], 2, 2)], { guests: [] }));
    expect(picked(nobody.candidates)).toEqual(["m1 s1 s2", "m2 s1 s2"]);
    expect(nobody.candidates[0].score).toBe(1000 * 1000 + 1000);
  });

  it("finds nothing, and checks nothing, when a slot cannot be filled", () => {
    const result = run(problemOf([slotOf([m1], 1, 1), slotOf([s1], 2, 2)]));
    expect(result.candidates).toEqual([]);
    expect(result.stats.combinationsChecked).toBe(0);
  });

  it("agrees with the slow, obviously right way on 400 random small problems", () => {
    let withPlans = 0;
    let overBudget = 0;
    let fewer = 0;
    for (let seed = 0; seed < 400; seed += 1) {
      const random = createSeededRandom(`menu-search-${seed}`);
      const guests = guestsNamed(...Array.from({ length: random.int(0, 5) }, (_, n) => `g${n}`));
      const points: Record<string, number[]> = {};
      const pool = (prefix: string, category: Dish["category"], count: number) =>
        Array.from({ length: count }, (_, n) => {
          const dish = dishOf(`${prefix}${n}`, category, random.int(2, 12) * 100);
          points[dish.id] = guests.map(() => random.weighted([[0, 2], [1, 1], [2, 2], [4, 6], [5, 1], [6, 3]]));
          return dish;
        });
      const sides = pool("s", "SIDE", random.int(2, 4));
      const slots: MenuSlot[] = [
        slotOf(pool("m", "MAIN", random.int(1, 4)), 1, random.int(1, 2)),
        // Half the time the sides are one slot of two, half the time two slots that share the course and the dishes.
        ...(random.chance(0.5)
          ? [slotOf(sides, 2, 2)]
          : [slotOf(sides.slice(0, 3), 1, 1), slotOf(sides.slice(1), 1, 1)]),
        slotOf(pool("d", "DESSERT", random.int(1, 3)), random.int(0, 1), 1),
        slotOf(pool("k", "DRINK", random.int(1, 3)), 1, 1)
      ];
      const problem = problemOf(slots, {
        guests,
        points,
        budgetCents: random.chance(0.3) ? Number.POSITIVE_INFINITY : random.int(20, 60) * 100,
        skipDishesAlreadyChosen: true
      });

      const fast = run(problem);
      const slow = everything(problem);
      const label = `seed ${seed}`;
      expect(selectPlansToShow(fast.candidates), label).toEqual(selectPlansToShow(slow.candidates));
      expect(fast.closestOverBudget, label).toEqual(slow.closestOverBudget);
      expect(fast.stats.combinationsChecked, label).toBeLessThanOrEqual(slow.stats.combinationsChecked);
      expect(fast.candidates.length, label).toBeLessThanOrEqual(6);
      withPlans += slow.candidates.length > 0 ? 1 : 0;
      overBudget += slow.closestOverBudget ? 1 : 0;
      fewer += fast.stats.combinationsChecked < slow.stats.combinationsChecked ? 1 : 0;
    }
    // The random problems must really exercise all three outcomes.
    expect(withPlans).toBeGreaterThan(100);
    expect(overBudget).toBeGreaterThan(10);
    expect(fewer).toBeGreaterThan(200);
  });
});
