import { describe, expect, it } from "vitest";
import type { Dish } from "@/lib/domain";
import {
  DIVERSITY_WINDOW_POINTS,
  compareRanks,
  isBetterRank,
  menuFamilyKey,
  scoreOfRank,
  selectPlansToShow,
  type MenuRank,
  type RankedCandidate
} from "@/lib/menu-engine/plan-ranking";

const rankOf = (lowestPoints: number, totalPoints: number, tableAppeal = 0, costCents = 1000): MenuRank => ({
  lowestPoints,
  totalPoints,
  tableAppeal,
  costCents
});

function plate(id: string, category: Dish["category"], hotpotRole?: Dish["hotpotRole"]): Dish {
  return {
    id,
    name: id,
    category,
    cuisine: "Test",
    baseServings: 4,
    estimatedCostCents: 1000,
    prepTimeMinutes: 10,
    spiceLevel: "NONE",
    spiceAdjustable: false,
    supportedEventTypes: ["DINNER"],
    tags: [],
    ingredients: [],
    ...(hotpotRole ? { hotpotRole } : {})
  };
}

/** A ranked menu whose title lists its dishes. The main decides the family unless more dishes are given. */
function rankedMenu(rank: MenuRank, ...dishes: Dish[]): RankedCandidate {
  return {
    key: dishes.map((dish) => dish.id).sort().join("|"),
    title: dishes.map((dish) => dish.id).join(" "),
    summary: "",
    score: 0,
    rank,
    estimatedCostCents: rank.costCents,
    warnings: [],
    dishes: dishes.map((dish) => ({ dish, servings: 4 }))
  };
}

const tacos = plate("tacos", "MAIN");
const pasta = plate("pasta", "MAIN");
const curry = plate("curry", "MAIN");
const stew = plate("stew", "MAIN");
const water = plate("water", "DRINK");
const juice = plate("juice", "DRINK");
const shown = (candidates: RankedCandidate[]) => selectPlansToShow(candidates).map((plan) => plan.title);

describe("comparing two menus", () => {
  it("looks at the least satisfied guest first, then all guests, then the table, then the price", () => {
    expect(compareRanks(rankOf(10, 20), rankOf(9, 99))).toBeLessThan(0);
    expect(compareRanks(rankOf(10, 21), rankOf(10, 20, 99))).toBeLessThan(0);
    expect(compareRanks(rankOf(10, 20, 3), rankOf(10, 20, 2, 1))).toBeLessThan(0);
    expect(compareRanks(rankOf(10, 20, 3, 900), rankOf(10, 20, 3, 1000))).toBeLessThan(0);
    expect(compareRanks(rankOf(10, 20, 3, 1000), rankOf(10, 20, 3, 1000))).toBe(0);
    expect(compareRanks(rankOf(9, 99), rankOf(10, 20))).toBeGreaterThan(0);
  });

  it("calls a menu better only when it is strictly better", () => {
    expect(isBetterRank(rankOf(10, 20), rankOf(10, 19))).toBe(true);
    expect(isBetterRank(rankOf(10, 20), rankOf(10, 20))).toBe(false);
    expect(isBetterRank(rankOf(10, 19), rankOf(10, 20))).toBe(false);
  });
});

describe("the score stored with a plan", () => {
  it("reads as the least satisfied guest's and the average guest's satisfaction in tenths of a percent", () => {
    // 4 courses: 24 points is 100%. Lowest 16 of 24 is 66.7%; total 57 of 72 for 3 guests is 79.2%.
    expect(scoreOfRank(rankOf(16, 57), 3, 4)).toBe(667 * 1000 + 792);
    expect(scoreOfRank(rankOf(24, 72), 3, 4)).toBe(1000 * 1000 + 1000);
    expect(scoreOfRank(rankOf(0, 0), 3, 4)).toBe(0);
  });

  it("does not depend on table appeal or price", () => {
    expect(scoreOfRank(rankOf(16, 57, 5, 100), 3, 4)).toBe(scoreOfRank(rankOf(16, 57, -5, 9000), 3, 4));
  });

  it("is the best possible score when there are no guests to disappoint", () => {
    expect(scoreOfRank(rankOf(0, 0), 0, 4)).toBe(1000 * 1000 + 1000);
  });

  it("sorts menus the way the ranking does, for every possible pair of satisfaction numbers", () => {
    for (const [guestCount, courseCount] of [[1, 3], [2, 4], [3, 6], [7, 4], [12, 6]]) {
      const best = courseCount * 6;
      const ranks: MenuRank[] = [];
      for (let lowest = 0; lowest <= best; lowest += 1) {
        // The total lies between "everyone at the lowest" and "everyone else at the best".
        const step = Math.max(1, Math.floor(((guestCount - 1) * (best - lowest)) / 7));
        for (let total = lowest * guestCount; total <= lowest + (guestCount - 1) * best; total += step) {
          ranks.push(rankOf(lowest, total));
        }
      }
      for (const a of ranks) {
        for (const b of ranks) {
          const scoreA = scoreOfRank(a, guestCount, courseCount);
          const scoreB = scoreOfRank(b, guestCount, courseCount);
          if (a.lowestPoints > b.lowestPoints) {
            expect(scoreA, `${JSON.stringify(a)} against ${JSON.stringify(b)}`).toBeGreaterThan(scoreB);
          } else if (a.lowestPoints === b.lowestPoints && a.totalPoints > b.totalPoints) {
            expect(scoreA, `${JSON.stringify(a)} against ${JSON.stringify(b)}`).toBeGreaterThanOrEqual(scoreB);
          }
        }
      }
    }
  });
});

describe("families of ranked menus", () => {
  it("treats menus that differ only in a drink, a hotpot sauce or a BBQ sauce as the same family", () => {
    const base = [tacos, plate("salad", "SIDE")];
    const family = (...extra: Dish[]) => menuFamilyKey(rankedMenu(rankOf(1, 1), ...base, ...extra));
    expect(family(water)).toBe(family(juice));
    expect(family(plate("tamari", "SAUCE", "SAUCE"))).toBe(family(plate("sesame", "SAUCE", "SAUCE")));
    expect(family(plate("lemon-herb", "SAUCE"))).toBe(family(plate("tomato", "SAUCE")));
    expect(family(water)).toBe("salad|tacos");
  });

  it("treats a different main, side or dessert as a different family", () => {
    const family = (...dishes: Dish[]) => menuFamilyKey(rankedMenu(rankOf(1, 1), ...dishes));
    expect(family(tacos, water)).not.toBe(family(pasta, water));
    expect(family(tacos, plate("salad", "SIDE"))).not.toBe(family(tacos, plate("bread", "SIDE")));
    expect(family(tacos, plate("cake", "DESSERT"))).not.toBe(family(tacos));
  });
});

describe("choosing which ranked plans to show", () => {
  it("shows the best menu of each of the three best families", () => {
    expect(
      shown([
        rankedMenu(rankOf(10, 30), tacos, juice),
        rankedMenu(rankOf(10, 40), tacos, water),
        rankedMenu(rankOf(10, 35), pasta, water),
        rankedMenu(rankOf(10, 20), curry, water),
        rankedMenu(rankOf(10, 10), stew, water)
      ])
    ).toEqual(["tacos water", "pasta water", "curry water"]);
  });

  it("offers another family only while the least satisfied guest loses at most the window", () => {
    expect(DIVERSITY_WINDOW_POINTS).toBe(2);
    const best = rankedMenu(rankOf(10, 40), tacos, water);
    const sameFamily = rankedMenu(rankOf(10, 30), tacos, juice);
    expect(shown([best, sameFamily, rankedMenu(rankOf(8, 99), pasta, water)])).toEqual(["tacos water", "pasta water", "tacos juice"]);
    expect(shown([best, sameFamily, rankedMenu(rankOf(7, 99), pasta, water)])).toEqual(["tacos water", "tacos juice", "pasta water"]);
  });

  it("fills up with the next best menus when fewer than three families qualify", () => {
    expect(
      shown([
        rankedMenu(rankOf(10, 40), tacos, water),
        rankedMenu(rankOf(10, 39), tacos, juice),
        rankedMenu(rankOf(10, 38), tacos, plate("tea", "DRINK")),
        rankedMenu(rankOf(10, 37), tacos, plate("milk", "DRINK"))
      ])
    ).toEqual(["tacos water", "tacos juice", "tacos tea"]);
  });

  it("keeps menus that are equal on every count in the order they were given", () => {
    const same = rankOf(10, 40, 2, 1000);
    expect(shown([rankedMenu(same, pasta, water), rankedMenu(same, tacos, water), rankedMenu(same, curry, water)])).toEqual([
      "pasta water",
      "tacos water",
      "curry water"
    ]);
  });

  it("shows the same dishes only once, leaves the given list alone, and returns plain plans", () => {
    const given = [
      rankedMenu(rankOf(9, 30), pasta, water),
      rankedMenu(rankOf(10, 40), tacos, water),
      rankedMenu(rankOf(10, 40), tacos, water)
    ];
    const before = given.map((candidate) => candidate.title);
    const plans = selectPlansToShow(given);
    expect(plans.map((plan) => plan.title)).toEqual(["tacos water", "pasta water"]);
    expect(given.map((candidate) => candidate.title)).toEqual(before);
    expect(Object.keys(plans[0]).sort()).toEqual(["dishes", "estimatedCostCents", "score", "summary", "title", "warnings"]);
    expect(selectPlansToShow([])).toEqual([]);
  });
});
