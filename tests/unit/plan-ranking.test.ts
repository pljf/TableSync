import { describe, expect, it } from "vitest";
import type { Dish } from "@/lib/domain";
import { DIVERSITY_SCORE_WINDOW, candidateFamilyKey, outranks, selectTopCandidates, type Candidate } from "@/lib/menu-engine/plan-ranking";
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
