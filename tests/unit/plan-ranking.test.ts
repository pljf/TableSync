import { describe, expect, it } from "vitest";
import type { Dish } from "@/lib/domain";
import {
  DIVERSITY_SCORE_WINDOW,
  DIVERSITY_WINDOW_POINTS,
  candidateFamilyKey,
  compareRanks,
  isBetterRank,
  menuFamilyKey,
  outranks,
  scoreOfRank,
  selectPlansToShow,
  selectTopCandidates,
  type Candidate,
  type MenuRank,
  type RankedCandidate
} from "@/lib/menu-engine/plan-ranking";
import { dishCatalog } from "@/lib/seed-data";

function dish(id: string): Dish {
  const match = dishCatalog.find((item) => item.id === id);
  if (!match) {
    throw new Error(`Missing test dish ${id}`);
  }
  return match;
}

/** A candidate made of the given dishes; the key is built the way the engine builds it. */
function candidate(score: number, dishIds: string[], title = dishIds.join(" + ")): Candidate {
  return {
    key: [...dishIds].sort().join("|"),
    title,
    summary: "",
    score,
    estimatedCostCents: 1000,
    warnings: [],
    dishes: dishIds.map((id) => ({ dish: dish(id), servings: 4 }))
  };
}

const curry = ["chickpea-curry", "steamed-rice"];
const tacos = ["chicken-taco-bowl", "tortilla-chips-side"];
const pasta = ["vegetarian-pasta-bake", "garlic-bread"];
const salmon = ["salmon-rice-bowl", "cucumber-salad"];
const titles = (candidates: Candidate[]) => selectTopCandidates(candidates).map((plan) => plan.title);

describe("menu families", () => {
  it("puts menus that differ only in the drink or in hotpot sauces into one family", () => {
    const withLemonade = candidate(80, [...curry, "lemonade"]);
    const withTea = candidate(80, [...curry, "iced-tea"]);
    expect(candidateFamilyKey(withLemonade)).toBe(candidateFamilyKey(withTea));
    expect(candidateFamilyKey(withLemonade)).toBe("chickpea-curry|steamed-rice");

    const hotpot = ["tomato-hotpot-broth", "hotpot-tofu"];
    expect(candidateFamilyKey(candidate(80, [...hotpot, "hotpot-garlic-tamari-sauce"]))).toBe(
      candidateFamilyKey(candidate(80, [...hotpot, "hotpot-ginger-sesame-sauce"]))
    );
  });

  it("treats a different main, side, dessert or BBQ sauce as a different family", () => {
    expect(candidateFamilyKey(candidate(80, curry))).not.toBe(candidateFamilyKey(candidate(80, tacos)));
    expect(candidateFamilyKey(candidate(80, [...curry, "brownies"]))).not.toBe(candidateFamilyKey(candidate(80, curry)));
    expect(candidateFamilyKey(candidate(80, [...curry, "bbq-tomato-sauce"]))).not.toBe(candidateFamilyKey(candidate(80, curry)));
  });
});

describe("ranking two menus", () => {
  it("puts the higher score first and breaks a tie by the smaller key", () => {
    const tea = candidate(80, [...curry, "iced-tea"]);
    const lemonade = candidate(80, [...curry, "lemonade"]);
    expect(outranks(candidate(81, tacos), tea)).toBe(true);
    expect(outranks(tea, candidate(81, tacos))).toBe(false);
    expect(outranks(tea, lemonade)).toBe(true);
    expect(outranks(lemonade, tea)).toBe(false);
  });

  it("lets neither of two identical menus outrank the other, so the first one met stays", () => {
    const first = candidate(80, ["chickpea-curry", "steamed-rice"]);
    const second = candidate(80, ["steamed-rice", "chickpea-curry"]);
    expect(outranks(first, second)).toBe(false);
    expect(outranks(second, first)).toBe(false);
  });

  it("agrees with the order the three-plan selection sorts by", () => {
    const menus = [candidate(70, tacos), candidate(90, pasta), candidate(80, [...curry, "lemonade"]), candidate(80, [...curry, "iced-tea"])];
    const sorted = [...menus].sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
    for (let index = 0; index + 1 < sorted.length; index += 1) {
      expect(outranks(sorted[index], sorted[index + 1])).toBe(true);
    }
  });
});

describe("choosing the three plans to show", () => {
  it("returns nothing when there is nothing to choose from", () => {
    expect(selectTopCandidates([])).toEqual([]);
  });

  it("shows the best menu of each of the three best families, not three drinks for one meal", () => {
    const picked = titles([
      candidate(90, [...curry, "lemonade"], "curry with lemonade"),
      candidate(89, [...curry, "iced-tea"], "curry with tea"),
      candidate(88, [...curry, "sparkling-water"], "curry with water"),
      candidate(85, [...tacos, "lemonade"], "tacos"),
      candidate(84, [...pasta, "lemonade"], "pasta"),
      candidate(83, [...salmon, "lemonade"], "salmon")
    ]);
    expect(picked).toEqual(["curry with lemonade", "tacos", "pasta"]);
  });

  it("only counts a family as an alternative while it is within the window of the best score", () => {
    expect(DIVERSITY_SCORE_WINDOW).toBe(10);
    const picked = titles([
      candidate(90, [...curry, "lemonade"], "curry with lemonade"),
      candidate(89, [...curry, "iced-tea"], "curry with tea"),
      candidate(80, [...tacos, "lemonade"], "tacos, exactly 10 below"),
      candidate(79, [...pasta, "lemonade"], "pasta, 11 below")
    ]);
    // Tacos are still inside the window. Pasta is not, so the third place goes to the next best menu overall.
    expect(picked).toEqual(["curry with lemonade", "tacos, exactly 10 below", "curry with tea"]);
  });

  it("fills up with the next best menus when there are fewer than three families", () => {
    const picked = titles([
      candidate(70, [...curry, "sparkling-water"], "third"),
      candidate(90, [...curry, "lemonade"], "first"),
      candidate(80, [...curry, "iced-tea"], "second"),
      candidate(60, [...curry, "brownies", "lemonade"], "far below")
    ]);
    expect(picked).toEqual(["first", "second", "third"]);
  });

  it("breaks a tie in score by the smaller key, whatever order the menus arrive in", () => {
    const tea = candidate(80, [...curry, "iced-tea"], "tea");
    const lemonade = candidate(80, [...curry, "lemonade"], "lemonade");
    const water = candidate(80, [...curry, "sparkling-water"], "water");
    expect(tea.key.localeCompare(lemonade.key)).toBeLessThan(0);
    expect(lemonade.key.localeCompare(water.key)).toBeLessThan(0);
    expect(titles([water, lemonade, tea])).toEqual(["tea", "lemonade", "water"]);
    expect(titles([lemonade, tea, water])).toEqual(["tea", "lemonade", "water"]);
  });

  it("never shows the same set of dishes twice, and keeps the copy that arrived first", () => {
    const first = candidate(90, ["chickpea-curry", "steamed-rice", "lemonade"], "first copy");
    const second = candidate(90, ["steamed-rice", "chickpea-curry", "lemonade"], "second copy");
    expect(second.key).toBe(first.key);
    expect(titles([first, second])).toEqual(["first copy"]);
    expect(titles([second, first])).toEqual(["second copy"]);
    expect(titles([first, second, candidate(85, [...tacos, "lemonade"], "tacos")])).toEqual(["first copy", "tacos"]);
  });

  it("returns plans without the internal key", () => {
    const [plan] = selectTopCandidates([candidate(90, curry)]);
    expect(Object.keys(plan).sort()).toEqual(["dishes", "estimatedCostCents", "score", "summary", "title", "warnings"]);
  });
});

// ---------------------------------------------------------------------------
// Ranking by the least satisfied guest
// ---------------------------------------------------------------------------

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

const tacosMain = plate("tacos", "MAIN");
const pastaMain = plate("pasta", "MAIN");
const curryMain = plate("curry", "MAIN");
const stewMain = plate("stew", "MAIN");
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
    const base = [tacosMain, plate("salad", "SIDE")];
    const family = (...extra: Dish[]) => menuFamilyKey(rankedMenu(rankOf(1, 1), ...base, ...extra));
    expect(family(water)).toBe(family(juice));
    expect(family(plate("tamari", "SAUCE", "SAUCE"))).toBe(family(plate("sesame", "SAUCE", "SAUCE")));
    expect(family(plate("lemon-herb", "SAUCE"))).toBe(family(plate("tomato", "SAUCE")));
    expect(family(water)).toBe("salad|tacos");
  });

  it("treats a different main, side or dessert as a different family", () => {
    const family = (...dishes: Dish[]) => menuFamilyKey(rankedMenu(rankOf(1, 1), ...dishes));
    expect(family(tacosMain, water)).not.toBe(family(pastaMain, water));
    expect(family(tacosMain, plate("salad", "SIDE"))).not.toBe(family(tacosMain, plate("bread", "SIDE")));
    expect(family(tacosMain, plate("cake", "DESSERT"))).not.toBe(family(tacosMain));
  });
});

describe("choosing which ranked plans to show", () => {
  it("shows the best menu of each of the three best families", () => {
    expect(
      shown([
        rankedMenu(rankOf(10, 30), tacosMain, juice),
        rankedMenu(rankOf(10, 40), tacosMain, water),
        rankedMenu(rankOf(10, 35), pastaMain, water),
        rankedMenu(rankOf(10, 20), curryMain, water),
        rankedMenu(rankOf(10, 10), stewMain, water)
      ])
    ).toEqual(["tacos water", "pasta water", "curry water"]);
  });

  it("offers another family only while the least satisfied guest loses at most the window", () => {
    expect(DIVERSITY_WINDOW_POINTS).toBe(2);
    const best = rankedMenu(rankOf(10, 40), tacosMain, water);
    const sameFamily = rankedMenu(rankOf(10, 30), tacosMain, juice);
    expect(shown([best, sameFamily, rankedMenu(rankOf(8, 99), pastaMain, water)])).toEqual(["tacos water", "pasta water", "tacos juice"]);
    expect(shown([best, sameFamily, rankedMenu(rankOf(7, 99), pastaMain, water)])).toEqual(["tacos water", "tacos juice", "pasta water"]);
  });

  it("fills up with the next best menus when fewer than three families qualify", () => {
    expect(
      shown([
        rankedMenu(rankOf(10, 40), tacosMain, water),
        rankedMenu(rankOf(10, 39), tacosMain, juice),
        rankedMenu(rankOf(10, 38), tacosMain, plate("tea", "DRINK")),
        rankedMenu(rankOf(10, 37), tacosMain, plate("milk", "DRINK"))
      ])
    ).toEqual(["tacos water", "tacos juice", "tacos tea"]);
  });

  it("keeps menus that are equal on every count in the order they were given", () => {
    const same = rankOf(10, 40, 2, 1000);
    expect(shown([rankedMenu(same, pastaMain, water), rankedMenu(same, tacosMain, water), rankedMenu(same, curryMain, water)])).toEqual([
      "pasta water",
      "tacos water",
      "curry water"
    ]);
  });

  it("shows the same dishes only once, leaves the given list alone, and returns plain plans", () => {
    const given = [
      rankedMenu(rankOf(9, 30), pastaMain, water),
      rankedMenu(rankOf(10, 40), tacosMain, water),
      rankedMenu(rankOf(10, 40), tacosMain, water)
    ];
    const before = given.map((candidate) => candidate.title);
    const plans = selectPlansToShow(given);
    expect(plans.map((plan) => plan.title)).toEqual(["tacos water", "pasta water"]);
    expect(given.map((candidate) => candidate.title)).toEqual(before);
    expect(Object.keys(plans[0]).sort()).toEqual(["dishes", "estimatedCostCents", "score", "summary", "title", "warnings"]);
    expect(selectPlansToShow([])).toEqual([]);
  });
});
