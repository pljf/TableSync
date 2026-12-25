import { describe, expect, it } from "vitest";
import { CLOSEST_SUBSET_ITEM_LIMIT, closestSubset } from "@/lib/shopping-engine/closest-subset";
import { createSeededRandom } from "../../scripts/lib/measurement/seeded-random";

function sumOf(costs: readonly number[], picked: readonly boolean[] | undefined): number | undefined {
  return picked?.reduce((sum, isPicked, index) => sum + (isPicked ? costs[index] : 0), 0);
}

/** The plain way: look at every set. Returns the smallest distance to the target, or undefined when no set qualifies. */
function smallestDistanceByTryingEverything(costs: readonly number[], target: number, min: number, max: number, size?: number): number | undefined {
  let best: number | undefined;
  for (let set = 0; set < 2 ** costs.length; set += 1) {
    let sum = 0;
    let count = 0;
    costs.forEach((cost, index) => {
      if ((set >> index) & 1) {
        sum += cost;
        count += 1;
      }
    });
    if (sum < min || sum > max || (size !== undefined && count !== size)) {
      continue;
    }
    const distance = Math.abs(sum - target);
    if (best === undefined || distance < best) {
      best = distance;
    }
  }
  return best;
}

describe("the set of costs closest to a target", () => {
  it("hits the target when some set adds up to it", () => {
    const costs = [500, 400, 300, 300, 300];
    expect(sumOf(costs, closestSubset(costs, 900, 0, 1800))).toBe(900);
    expect(sumOf(costs, closestSubset(costs, 1800, 0, 1800))).toBe(1800);
    expect(closestSubset(costs, 0, 0, 1800)).toEqual([false, false, false, false, false]);
  });

  it("gets as close as it can when no set adds up to the target", () => {
    // The possible sums are 0, 400, 500 and 900; 900 is the closest to 800.
    expect(closestSubset([500, 400], 800, 0, 5000)).toEqual([true, true]);
    // 700 and 1,300 are both 300 away from 1,000. The one found first is returned, the same one every time.
    expect(closestSubset([700, 600], 1000, 0, 5000)).toEqual([true, false]);
  });

  it("stays inside the range even when a set outside it is closer", () => {
    // 600 + 500 is exactly 1,100 but over the maximum of 1,000; the closest allowed sum is 600 + 400.
    expect(closestSubset([600, 500, 400], 1100, 0, 1000)).toEqual([true, false, true]);
    // The target is below the range: the smallest allowed sum wins.
    expect(sumOf([600, 500, 400], closestSubset([600, 500, 400], 0, 450, 2000))).toBe(500);
  });

  it("can ask for an exact number of items", () => {
    // Exactly two items within 1,000: 800 + 150 (900 + 150 and 900 + 800 are over).
    expect(closestSubset([900, 800, 150], 1000, 0, 1000, 2)).toEqual([false, true, true]);
    expect(closestSubset([900, 800, 150], 1000, 0, 1000, 1)).toEqual([true, false, false]);
    expect(closestSubset([900, 800, 150], 1000, 0, 2000, 3)).toEqual([true, true, true]);
    expect(closestSubset([900, 800, 150], 1000, 0, 2000, 0)).toEqual([false, false, false]);
  });

  it("returns nothing when no set qualifies", () => {
    expect(closestSubset([600, 500, 400], 1000, 1501, 5000)).toBeUndefined();
    expect(closestSubset([600, 500, 400], 1000, 100, 300)).toBeUndefined();
    expect(closestSubset([600, 500, 400], 1000, 800, 700)).toBeUndefined();
    expect(closestSubset([600, 500, 400], 1000, 0, 5000, 4)).toBeUndefined();
    expect(closestSubset([600, 500, 400], 1000, 0, 5000, -1)).toBeUndefined();
    expect(closestSubset([600, 500, 400], 1000, 0, 5000, 1.5)).toBeUndefined();
    expect(closestSubset([600, 500, 400], 1000, 0, 900, 2)).toEqual([false, true, true]);
  });

  it("handles an empty list and a single cost", () => {
    expect(closestSubset([], 0, 0, 0)).toEqual([]);
    expect(closestSubset([], 500, 0, 1000)).toEqual([]);
    expect(closestSubset([], 500, 1, 1000)).toBeUndefined();
    expect(closestSubset([300], 500, 0, 1000)).toEqual([true]);
    expect(closestSubset([300], 100, 0, 1000)).toEqual([false]);
  });

  it("agrees with looking at every set, on 4,000 seeded inputs", () => {
    const random = createSeededRandom("closest subset");
    let nothingQualified = 0;
    let withSize = 0;
    for (let round = 0; round < 4000; round += 1) {
      const costs = Array.from({ length: random.int(0, 11) }, () =>
        random.chance(0.1) ? 0 : random.chance(0.3) ? random.int(1, 6) * 250 : random.int(1, 2500));
      const total = costs.reduce((sum, cost) => sum + cost, 0);
      const min = random.chance(0.5) ? 0 : random.int(-200, total + 200);
      const max = random.chance(0.3) ? total : random.int(-200, total + 200);
      // Whole and half cents, inside and outside the range.
      const target = random.int(-400, 2 * total + 400) / 2;
      const size = random.chance(0.4) ? random.int(0, costs.length + 1) : undefined;

      const picked = closestSubset(costs, target, min, max, size);
      const expected = smallestDistanceByTryingEverything(costs, target, min, max, size);
      if (expected === undefined) {
        expect(picked, `input ${round}`).toBeUndefined();
        nothingQualified += 1;
        continue;
      }
      const sum = sumOf(costs, picked)!;
      expect(picked, `input ${round}`).toHaveLength(costs.length);
      expect(sum, `input ${round}: at least the minimum`).toBeGreaterThanOrEqual(min);
      expect(sum, `input ${round}: at most the maximum`).toBeLessThanOrEqual(max);
      if (size !== undefined) {
        expect(picked!.filter(Boolean), `input ${round}: the asked number of items`).toHaveLength(size);
        withSize += 1;
      }
      expect(Math.abs(sum - target), `input ${round}: as close as any set`).toBe(expected);
    }
    // Both outcomes and both kinds of question must have been exercised.
    expect(nothingQualified).toBeGreaterThan(300);
    expect(withSize).toBeGreaterThan(300);
  });

  it("finds one set among 16.7 million: 24 costs that are powers of two reach every whole amount", () => {
    const costs = Array.from({ length: 24 }, (_, index) => 2 ** index);
    for (const target of [0, 1, 9_999_999, 12_345_678, 2 ** 24 - 1]) {
      const picked = closestSubset(costs, target, 0, 2 ** 24);
      // With powers of two the only set that adds up to the target is its binary form.
      expect(picked).toEqual(costs.map((_cost, index) => ((target >> index) & 1) === 1));
    }
    // With exactly 12 items: 2^12 - 1 is the twelve smallest together.
    expect(sumOf(costs, closestSubset(costs, 0, 0, 2 ** 24, 12))).toBe(2 ** 12 - 1);
  });

  it("gives the same answer every time and refuses more costs than it can handle", () => {
    const costs = [750, 500, 500, 250, 250, 250];
    expect(closestSubset(costs, 1250, 0, 2500)).toEqual(closestSubset(costs, 1250, 0, 2500));
    expect(CLOSEST_SUBSET_ITEM_LIMIT).toBe(30);
    expect(() => closestSubset(Array.from({ length: 31 }, () => 100), 500, 0, 5000)).toThrow(RangeError);
  });
});
