import { describe, expect, it } from "vitest";
import type { Dish, Guest } from "@/lib/domain";
import { selectTopCandidates, type Candidate } from "@/lib/menu-engine/plan-ranking";
import { combinations, scaledCost, searchMenus, type MenuSearchProblem, type MenuSlot } from "@/lib/menu-engine/plan-search";
import { createSearchStats } from "@/lib/menu-engine/search-stats";
import { demoGuests } from "@/lib/seed-data";
import { createSeededRandom } from "../../scripts/lib/measurement/seeded-random";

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

const servingsOf = (count: number) => (choice: Dish[]) => choice.map(() => count);
const slotOf = (pool: Dish[], min: number, max: number, extra: Partial<MenuSlot> = {}): MenuSlot => ({
  pool,
  min,
  max,
  servings: servingsOf(4),
  ...extra
});

type Facts = {
  guests?: Guest[];
  scores?: Record<string, number>;
  /** Dishes listed here are safe only for these guests; every other dish is safe for everyone. */
  safeOnlyFor?: Record<string, string[]>;
  likedBy?: Record<string, string[]>;
  budgetCents?: number;
  skipDishesAlreadyChosen?: boolean;
};

function problemOf(slots: MenuSlot[], facts: Facts = {}): MenuSearchProblem {
  const guests = facts.guests ?? guestsNamed("ann", "bo");
  return {
    slots,
    guests,
    dishScore: (dish) => facts.scores?.[dish.id] ?? 50,
    safeGuestIds: (dish) => facts.safeOnlyFor?.[dish.id] ?? guests.map((guest) => guest.id),
    likedGuestIds: (dish) => facts.likedBy?.[dish.id] ?? [],
    coverageGroups: [(dish) => dish.category === "MAIN", (dish) => dish.category === "SIDE"],
    scoreConstant: 10,
    budgetCents: facts.budgetCents ?? Number.POSITIVE_INFINITY,
    skipDishesAlreadyChosen: facts.skipDishesAlreadyChosen,
    buildCandidate: (selection, details) => ({
      key: details.key,
      title: selection.flat().map((dish) => dish.id).join(" "),
      summary: "",
      score: details.score,
      estimatedCostCents: details.estimatedCostCents,
      warnings: [],
      dishes: selection.flat().map((dish, index) => ({ dish, servings: details.servings.flat()[index] }))
    })
  };
}

const run = (problem: MenuSearchProblem) => {
  const stats = createSearchStats();
  return { ...searchMenus(problem, stats), stats };
};
const titles = (candidates: Candidate[]) => candidates.map((candidate) => candidate.title);
/** The plans the app would show, chosen from a list of candidates. */
const picked = (candidates: Candidate[]) => selectTopCandidates([...candidates]).map((plan) => plan.title);

/**
 * The slow, obviously right way: build every menu with plain nested choices and
 * check each rule one at a time. Written without anything from the search itself.
 */
function everyMenu(problem: MenuSearchProblem): { candidates: Candidate[]; closestOverBudget?: Candidate } {
  const subsets = (pool: Dish[], size: number, from = 0): Dish[][] =>
    size === 0 ? [[]] : pool.slice(from).flatMap((dish, offset) => subsets(pool, size - 1, from + offset + 1).map((rest) => [dish, ...rest]));
  const choices = problem.slots.map((slot) => {
    const all: Dish[][] = [];
    for (let size = slot.min; size <= slot.max; size += 1) {
      all.push(...subsets(slot.pool, size));
    }
    return all;
  });
  const candidates: Candidate[] = [];
  let closest: Candidate | undefined;

  const visit = (selection: Dish[][]) => {
    if (selection.length < problem.slots.length) {
      for (const choice of choices[selection.length]) {
        const repeats = choice.some((dish) => selection.flat().some((earlier) => earlier.id === dish.id));
        if (!(problem.skipDishesAlreadyChosen && repeats)) {
          visit([...selection, choice]);
        }
      }
      return;
    }
    const dishes = selection.flat();
    const followsRules = problem.slots.every((slot, index) => !slot.accepts || slot.accepts(selection[index]));
    const coversAll = problem.guests.every((guest) =>
      problem.coverageGroups.every((belongs) => dishes.some((dish) => belongs(dish) && [...problem.safeGuestIds(dish)].includes(guest.id)))
    );
    if (!followsRules || !coversAll) {
      return;
    }
    const servings = problem.slots.map((slot, index) => slot.servings(selection[index]));
    const cost = selection.flatMap((choice, index) => choice.map((dish, position) => scaledCost(dish, servings[index][position]))).reduce((sum, value) => sum + value, 0);
    const liked = new Set(dishes.flatMap((dish) => [...problem.likedGuestIds(dish)]));
    const bonus = problem.slots.reduce((sum, slot, index) => sum + (selection[index].length > 0 ? (slot.scoreBonusWhenFilled ?? 0) : 0), 0);
    const average = dishes.reduce((sum, dish) => sum + problem.dishScore(dish), 0) / dishes.length;
    const candidate = problem.buildCandidate(selection, {
      key: dishes.map((dish) => dish.id).sort().join("|"),
      servings,
      estimatedCostCents: cost,
      score: Math.round(average + problem.scoreConstant + bonus + liked.size * 4)
    });
    if (cost > problem.budgetCents) {
      if (!closest || cost < closest.estimatedCostCents || (cost === closest.estimatedCostCents && candidate.score > closest.score)) {
        closest = candidate;
      }
    } else {
      candidates.push(candidate);
    }
  };
  visit([]);
  return { candidates, ...(closest ? { closestOverBudget: closest } : {}) };
}

const m1 = dishOf("m1", "MAIN", 2000);
const m2 = dishOf("m2", "MAIN", 2400);
const s1 = dishOf("s1", "SIDE", 600);
const s2 = dishOf("s2", "SIDE", 800);
const d1 = dishOf("d1", "DESSERT", 900);

describe("helpers shared by the search", () => {
  it("lists every way to take some items, in list order", () => {
    expect(combinations(["a", "b", "c"], 0)).toEqual([[]]);
    expect(combinations(["a", "b", "c"], 1)).toEqual([["a"], ["b"], ["c"]]);
    expect(combinations(["a", "b", "c"], 2)).toEqual([["a", "b"], ["a", "c"], ["b", "c"]]);
    expect(combinations(["a", "b"], 3)).toEqual([]);
  });

  it("scales a dish's price to the servings and rounds to whole cents", () => {
    expect(scaledCost(dishOf("x", "MAIN", 1000), 6)).toBe(1500);
    expect(scaledCost(dishOf("x", "MAIN", 999), 5)).toBe(1249);
  });
});

describe("menu search", () => {
  it("tries every menu when none can be ruled out, and keeps only the ones that can still be picked", () => {
    const problem = problemOf([slotOf([m1, m2], 1, 2), slotOf([s1, s2], 1, 1)]);
    const result = run(problem);
    // All six menus score the same, so nothing can be cut and the key decides.
    expect(result.stats).toEqual({ combinationsChecked: 6, branchesCut: { budget: 0, coverage: 0, score: 0 } });
    // Kept in the order they were met: slots in order, smaller choices first, then pool order.
    expect(titles(result.candidates)).toEqual(["m1 s1", "m1 m2 s1", "m1 m2 s2"]);
    expect(picked(result.candidates)).toEqual(["m1 m2 s1", "m1 m2 s2", "m1 s1"]);
    expect(picked(result.candidates)).toEqual(picked(everyMenu(problem).candidates));
    expect(result.closestOverBudget).toBeUndefined();
  });

  it("skips menus that cannot score high enough to be picked", () => {
    const mains = ["great", "good", "fine", "poor", "bad"].map((id) => dishOf(id, "MAIN"));
    const sides = ["sa", "sb", "sc", "sd"].map((id) => dishOf(id, "SIDE"));
    const problem = problemOf([slotOf(mains, 1, 1), slotOf(sides, 2, 2), slotOf([d1], 0, 1)], {
      scores: { great: 90, good: 80, fine: 70, poor: 20, bad: 10 }
    });
    const result = run(problem);
    const all = everyMenu(problem).candidates;
    expect(all).toHaveLength(5 * 6 * 2);
    expect(picked(result.candidates)).toEqual(picked(all));
    // "poor" and "bad" cannot come within reach of the three best families, whatever is added to them.
    expect(result.stats.branchesCut.score).toBeGreaterThanOrEqual(2);
    expect(result.stats.combinationsChecked).toBeLessThanOrEqual(3 * 6 * 2);
    expect(result.candidates.every((candidate) => !/poor|bad/.test(candidate.title))).toBe(true);
  });

  it("never cuts a branch that could still tie with a kept menu", () => {
    const mains = ["a", "b", "c", "d"].map((id) => dishOf(id, "MAIN"));
    const problem = problemOf([slotOf(mains, 1, 1), slotOf([s1, s2], 1, 1)], { scores: { a: 61, b: 60, c: 60, d: 60 } });
    const result = run(problem);
    // The two "a" menus score 66. Every other menu scores exactly 65, the same as the
    // third-best menu kept, so the key decides and each of them has to be looked at.
    expect(result.stats).toMatchObject({ combinationsChecked: 8, branchesCut: { score: 0 } });
    expect(picked(result.candidates)).toEqual(picked(everyMenu(problem).candidates));
  });

  it("keeps at most six menus however many there are", () => {
    const mains = Array.from({ length: 6 }, (_, index) => dishOf(`main${index}`, "MAIN"));
    const sides = Array.from({ length: 6 }, (_, index) => dishOf(`side${index}`, "SIDE"));
    const drinks = Array.from({ length: 4 }, (_, index) => dishOf(`drink${index}`, "DRINK"));
    const problem = problemOf([slotOf(mains, 1, 2), slotOf(sides, 2, 2), slotOf(drinks, 1, 1)]);
    const result = run(problem);
    expect(everyMenu(problem).candidates.length).toBe((6 + 15) * 15 * 4);
    expect(result.candidates.length).toBeLessThanOrEqual(6);
    expect(picked(result.candidates)).toEqual(picked(everyMenu(problem).candidates));
  });

  it("tries an optional slot empty first", () => {
    const result = run(problemOf([slotOf([m1], 1, 1), slotOf([s1], 1, 1), slotOf([d1], 0, 1)]));
    expect(titles(result.candidates)).toEqual(["m1 s1", "m1 s1 d1"]);
  });

  it("identifies a menu by its dish ids in sorted order", () => {
    const [candidate] = run(problemOf([slotOf([m2], 1, 1), slotOf([s1], 1, 1), slotOf([d1], 1, 1)])).candidates;
    expect(candidate.key).toBe("d1|m2|s1");
  });

  it("scores a menu as the average dish score, plus the constant, plus bonuses, plus 4 per guest who likes something", () => {
    const facts: Facts = {
      scores: { m1: 60, s1: 40, d1: 45 },
      likedBy: { m1: ["ann"], s1: ["ann", "bo"], d1: ["ann"] }
    };
    const withoutDessert = run(problemOf([slotOf([m1], 1, 1), slotOf([s1], 1, 1)], facts)).candidates[0];
    // (60 + 40) / 2 = 50, + 10, + 2 guests * 4.
    expect(withoutDessert.score).toBe(68);

    const slots = [slotOf([m1], 1, 1), slotOf([s1], 1, 1), slotOf([d1], 1, 1, { scoreBonusWhenFilled: 4 })];
    // (60 + 40 + 45) / 3 = 48.33, + 10, + 4 bonus, + 8 = 70.33, rounded.
    expect(run(problemOf(slots, facts)).candidates[0].score).toBe(70);
  });

  it("takes servings from each slot and adds up the scaled prices", () => {
    const slots = [slotOf([m1, m2], 2, 2, { servings: () => [3, 5] }), slotOf([s1], 1, 1, { servings: servingsOf(8) })];
    const [candidate] = run(problemOf(slots)).candidates;
    expect(candidate.dishes.map((item) => [item.dish.id, item.servings])).toEqual([["m1", 3], ["m2", 5], ["s1", 8]]);
    // 2000 * 3/4 + 2400 * 5/4 + 600 * 8/4.
    expect(candidate.estimatedCostCents).toBe(1500 + 3000 + 1200);
  });

  it("only keeps menus that give every guest a safe dish from each coverage group", () => {
    const result = run(problemOf([slotOf([m1, m2], 1, 2), slotOf([s1, s2], 1, 1)], { safeOnlyFor: { m1: ["ann"], s2: ["bo"] } }));
    // Bo cannot eat m1, so m1 alone is out. Ann cannot eat s2, so s2 is out.
    expect(titles(result.candidates)).toEqual(["m2 s1", "m1 m2 s1"]);
  });

  it("drops a branch as soon as the slots still to come cannot cover a guest", () => {
    const slots = [slotOf([m1, m2], 1, 1), slotOf([s1, s2], 1, 1), slotOf([d1], 0, 1)];
    const problem = problemOf(slots, { safeOnlyFor: { m1: ["ann"] } });
    const result = run(problem);
    // Bo cannot eat m1 and no later slot holds another main, so m1's 4 menus are never built.
    expect(picked(result.candidates)).toEqual(picked(everyMenu(problem).candidates));
    expect(result.candidates.every((candidate) => !candidate.title.includes("m1"))).toBe(true);
    expect(result.stats.combinationsChecked).toBe(4);
    expect(result.stats.branchesCut.coverage).toBe(1);
  });

  it("keeps a branch while a later slot can still cover the guest", () => {
    const lateSide = dishOf("late-side", "SIDE", 500);
    const slots = [slotOf([m1], 1, 1), slotOf([s1], 1, 1), slotOf([lateSide], 0, 1)];
    const result = run(problemOf(slots, { safeOnlyFor: { s1: ["ann"] } }));
    // After s1, Bo still has no safe side, but the last slot can give him one.
    expect(titles(result.candidates)).toEqual(["m1 s1 late-side"]);
    expect(result.stats.branchesCut.coverage).toBe(1);
  });

  it("drops choices that break a slot's own structure rule, without building their menus", () => {
    const needsM2 = slotOf([m1, m2], 1, 2, { accepts: (choice) => choice.includes(m2) });
    const problem = problemOf([needsM2, slotOf([s1, s2], 1, 1)]);
    const result = run(problem);
    expect(picked(result.candidates)).toEqual(picked(everyMenu(problem).candidates));
    expect(result.candidates.every((candidate) => candidate.title.includes("m2"))).toBe(true);
    expect(result.stats.combinationsChecked).toBe(4);
  });

  it("keeps menus within the budget, including one that costs exactly the budget", () => {
    const result = run(problemOf([slotOf([m1, m2], 1, 1), slotOf([s1, s2], 1, 1)], { budgetCents: 2800 }));
    // m1+s1 = 2600, m1+s2 = 2800, m2+s1 = 3000, m2+s2 = 3200.
    expect(titles(result.candidates)).toEqual(["m1 s1", "m1 s2"]);
  });

  it("stops building a menu as soon as the cheapest way to finish it would go over the budget", () => {
    const pricey = dishOf("pricey", "MAIN", 9000);
    const slots = [slotOf([m1, pricey], 1, 1), slotOf([s1, s2], 1, 1), slotOf([d1], 0, 1)];
    const result = run(problemOf(slots, { budgetCents: 2700 }));
    // Only m1 + s1 (2600) fits. "pricey" is dropped at once, without trying its 4 menus.
    expect(titles(result.candidates)).toEqual(["m1 s1"]);
    expect(result.stats.combinationsChecked).toBe(1);
    expect(result.stats.branchesCut.budget).toBeGreaterThanOrEqual(3);
    expect(run(problemOf(slots)).stats).toMatchObject({ combinationsChecked: 8, branchesCut: { budget: 0 } });
  });

  it("looks for the cheapest menu only among menus over the budget, and stops as soon as a branch cannot beat it", () => {
    const pricey = dishOf("pricey", "MAIN", 9000);
    const slots = [slotOf([m1, pricey], 1, 1), slotOf([s1, s2], 1, 1), slotOf([d1], 0, 1)];
    const result = run(problemOf(slots, { budgetCents: 100 }));
    expect(result.candidates).toEqual([]);
    expect(result.closestOverBudget?.title).toBe("m1 s1");
    // After m1 + s1 is found, every other branch costs at least as much and is dropped or loses the tie.
    expect(result.stats.combinationsChecked).toBeLessThan(8);
  });

  it("reports the cheapest covering menu when nothing fits the budget", () => {
    const result = run(problemOf([slotOf([m1, m2], 1, 1), slotOf([s1, s2], 1, 1)], { budgetCents: 100, safeOnlyFor: { m1: ["ann"] } }));
    expect(result.candidates).toEqual([]);
    // m1 would be cheaper but does not cover Bo.
    expect(result.closestOverBudget?.title).toBe("m2 s1");
    expect(result.closestOverBudget?.estimatedCostCents).toBe(3000);
  });

  it("breaks a tie for the cheapest menu by the higher score, then by the menu met first", () => {
    const a = dishOf("a", "MAIN", 2000);
    const b = dishOf("b", "MAIN", 2000);
    const c = dishOf("c", "MAIN", 2000);
    const slots = [slotOf([a, b, c], 1, 1), slotOf([s1], 1, 1)];
    expect(run(problemOf(slots, { budgetCents: 1, scores: { a: 50, b: 70, c: 60 } })).closestOverBudget?.title).toBe("b s1");
    expect(run(problemOf(slots, { budgetCents: 1, scores: { a: 50, b: 70, c: 70 } })).closestOverBudget?.title).toBe("b s1");
  });

  it("reports nothing over budget when the room has no budget or no menu covers everyone", () => {
    const uncoverable = problemOf([slotOf([m1], 1, 1), slotOf([s1], 1, 1)], { budgetCents: 100, safeOnlyFor: { m1: ["ann"] } });
    expect(run(uncoverable)).toMatchObject({ candidates: [] });
    expect(run(uncoverable).closestOverBudget).toBeUndefined();
    expect(run(problemOf([slotOf([m1], 1, 1), slotOf([], 1, 1)])).closestOverBudget).toBeUndefined();
  });

  it("does not serve a dish twice when it sits in two pools, if asked not to", () => {
    const both = dishOf("both", "SIDE");
    const slots = [slotOf([m1], 1, 1), slotOf([both, s1], 1, 1), slotOf([both, s2], 1, 1)];
    expect(titles(run(problemOf(slots, { skipDishesAlreadyChosen: true })).candidates)).toEqual(["m1 both s2", "m1 s1 both", "m1 s1 s2"]);
    expect(titles(run(problemOf(slots)).candidates)).toContain("m1 both both");
  });

  it("handles more guests than fit in one machine word", () => {
    const guests = guestsNamed(...Array.from({ length: 40 }, (_, index) => `guest-${index}`));
    const allButLast = guests.slice(0, 39).map((guest) => guest.id);
    const facts: Facts = { guests, safeOnlyFor: { m1: allButLast }, likedBy: { m1: ["guest-0", "guest-35"], s1: ["guest-35", "guest-39"] } };
    const result = run(problemOf([slotOf([m1, m2], 1, 2), slotOf([s1], 1, 1)], facts));
    // m1 alone leaves guest 39 without a main.
    expect(titles(result.candidates)).toEqual(["m2 s1", "m1 m2 s1"]);
    // m2 s1: liked by guests 35 and 39. m1 m2 s1: liked by 0, 35 and 39.
    expect(result.candidates.map((candidate) => candidate.score)).toEqual([50 + 10 + 2 * 4, 50 + 10 + 3 * 4]);
  });

  it("finds nothing, and checks nothing, when a slot cannot be filled", () => {
    expect(run(problemOf([slotOf([m1], 1, 1), slotOf([s1], 2, 2)])).candidates).toEqual([]);
    expect(run(problemOf([slotOf([m1], 1, 1), slotOf([s1], 2, 2)])).stats.combinationsChecked).toBe(0);
  });

  it("agrees with the slow, obviously right way on 300 random small problems", () => {
    let withMenus = 0;
    let overBudget = 0;
    for (let seed = 0; seed < 300; seed += 1) {
      const random = createSeededRandom(`plan-search-${seed}`);
      const guests = guestsNamed(...Array.from({ length: random.int(0, 5) }, (_, index) => `g${index}`));
      const someGuests = () => guests.filter(() => random.chance(0.75)).map((guest) => guest.id);
      const categories: Array<Dish["category"]> = ["MAIN", "SIDE", "DRINK", "DESSERT"];
      const scores: Record<string, number> = {};
      const safeOnlyFor: Record<string, string[]> = {};
      const likedBy: Record<string, string[]> = {};
      const shared = dishOf("shared", "SIDE", 500);
      const shareDishes = random.chance(0.3);
      const slots = Array.from({ length: random.int(2, 4) }, (_, slotIndex) => {
        const pool = Array.from({ length: random.int(1, 4) }, (_, index) => {
          const dish = dishOf(`${categories[slotIndex].toLowerCase()}${index}`, categories[slotIndex], 300 * random.int(1, 6));
          // Narrow ranges make many exact ties; wide ranges give the score bound something to cut.
          scores[dish.id] = seed % 2 === 0 ? random.int(40, 44) : random.int(20, 80);
          if (random.chance(0.4)) safeOnlyFor[dish.id] = someGuests();
          likedBy[dish.id] = guests.filter(() => random.chance(0.3)).map((guest) => guest.id);
          return dish;
        });
        const min = random.int(slotIndex < 2 ? 1 : 0, 1);
        return slotOf(shareDishes && slotIndex >= 1 ? [...pool, shared] : pool, min, random.int(min, 2), {
          servings: servingsOf(random.int(2, 6)),
          ...(slotIndex === 3 ? { scoreBonusWhenFilled: 4 } : {}),
          ...(random.chance(0.2) ? { accepts: (choice: Dish[]) => choice.length !== 1 || !choice[0].id.endsWith("0") } : {})
        });
      });
      const problem = problemOf(slots, {
        guests,
        scores,
        safeOnlyFor,
        likedBy,
        budgetCents: random.chance(0.3) ? Number.POSITIVE_INFINITY : 400 * random.int(1, 12),
        skipDishesAlreadyChosen: shareDishes
      });

      const expected = everyMenu(problem);
      const actual = run(problem);
      // The same three plans, built from a short list that is part of the full list and in the same order.
      expect(selectTopCandidates([...actual.candidates]), `seed ${seed}`).toEqual(selectTopCandidates([...expected.candidates]));
      expect(actual.candidates.length, `seed ${seed}`).toBeLessThanOrEqual(6);
      const positions = actual.candidates.map((kept) => expected.candidates.findIndex((candidate) => candidate.title === kept.title));
      expect(positions.every((position) => position >= 0), `seed ${seed}`).toBe(true);
      expect(positions, `seed ${seed}`).toEqual([...positions].sort((a, b) => a - b));
      if (expected.candidates.length > 0) {
        // Only menus that follow every hard rule are ever completed, and usually far fewer than all of them.
        expect(actual.stats.combinationsChecked, `seed ${seed}`).toBeLessThanOrEqual(expected.candidates.length);
      }
      if (expected.candidates.length === 0) {
        expect(actual.closestOverBudget, `seed ${seed}`).toEqual(expected.closestOverBudget);
        overBudget += expected.closestOverBudget ? 1 : 0;
      } else {
        withMenus += 1;
      }
    }
    expect(withMenus).toBeGreaterThan(50);
    expect(overBudget).toBeGreaterThan(20);
  });
});
