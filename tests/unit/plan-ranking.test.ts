import { describe, expect, it } from "vitest";
import { compareRanks, isBetterRank, scoreOfRank, type MenuRank } from "@/lib/menu-engine/plan-ranking";

const rankOf = (lowestPoints: number, totalPoints: number, tableAppeal = 0, costCents = 1000, repeatedDishes = 0): MenuRank => ({
  lowestPoints,
  totalPoints,
  tableAppeal,
  repeatedDishes,
  costCents
});

describe("comparing two menus", () => {
  it("looks at the least satisfied guest first, then all guests, then the table, then the price", () => {
    expect(compareRanks(rankOf(10, 20), rankOf(9, 99))).toBeLessThan(0);
    expect(compareRanks(rankOf(10, 21), rankOf(10, 20, 99))).toBeLessThan(0);
    expect(compareRanks(rankOf(10, 20, 3), rankOf(10, 20, 2, 1))).toBeLessThan(0);
    expect(compareRanks(rankOf(10, 20, 3, 900), rankOf(10, 20, 3, 1000))).toBeLessThan(0);
    expect(compareRanks(rankOf(10, 20, 3, 1000), rankOf(10, 20, 3, 1000))).toBe(0);
    expect(compareRanks(rankOf(9, 99), rankOf(10, 20))).toBeGreaterThan(0);
  });

  it("prefers dishes that were not offered yet over a lower price, but never over what the guests like", () => {
    expect(compareRanks(rankOf(10, 20, 3, 1000, 0), rankOf(10, 20, 3, 900, 1))).toBeLessThan(0);
    expect(compareRanks(rankOf(10, 20, 3, 1000, 2), rankOf(10, 20, 2, 1000, 0))).toBeLessThan(0);
    expect(compareRanks(rankOf(10, 20, 3, 900, 1), rankOf(10, 20, 3, 1000, 1))).toBeLessThan(0);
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

  it("does not depend on table appeal, repeated dishes or price", () => {
    expect(scoreOfRank(rankOf(16, 57, 5, 100, 0), 3, 4)).toBe(scoreOfRank(rankOf(16, 57, -5, 9000, 4), 3, 4));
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
