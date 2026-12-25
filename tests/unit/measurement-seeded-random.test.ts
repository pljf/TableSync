import { describe, expect, it } from "vitest";
import { createSeededRandom, seedFrom } from "../../scripts/lib/measurement/seeded-random";

function draws(seed: number | string, count: number): number[] {
  const random = createSeededRandom(seed);
  return Array.from({ length: count }, () => random.next());
}

describe("seeded random source", () => {
  it("repeats the same values for the same seed and differs for another seed", () => {
    expect(draws(42, 50)).toEqual(draws(42, 50));
    expect(draws("room-a", 50)).toEqual(draws("room-a", 50));
    expect(draws(42, 50)).not.toEqual(draws(43, 50));
  });

  it("keeps its exact sequence, so saved measurements stay reproducible", () => {
    // Recorded from this implementation. A change here means every saved baseline must be regenerated.
    expect(draws(1, 5)).toEqual([
      0.6270739405881613, 0.002735721180215478, 0.5274470399599522, 0.9810509674716741, 0.9683778982143849
    ]);
  });

  it("only produces numbers from 0 up to, but not including, 1", () => {
    expect(draws(7, 5000).every((value) => value >= 0 && value < 1)).toBe(true);
  });

  it("draws whole numbers across the full range, both ends included", () => {
    const random = createSeededRandom(3);
    const seen = new Set(Array.from({ length: 500 }, () => random.int(2, 5)));
    expect([...seen].sort()).toEqual([2, 3, 4, 5]);
    expect(random.int(9, 9)).toBe(9);
    expect(() => random.int(5, 2)).toThrow(RangeError);
    expect(() => random.int(0.5, 2)).toThrow(RangeError);
  });

  it("follows the requested probability for chance()", () => {
    const random = createSeededRandom(11);
    const hits = Array.from({ length: 10000 }, () => random.chance(0.25)).filter(Boolean).length;
    expect(hits).toBeGreaterThan(2300);
    expect(hits).toBeLessThan(2700);
    expect(random.chance(0)).toBe(false);
    expect(random.chance(1)).toBe(true);
  });

  it("picks every item of a list and refuses an empty list", () => {
    const random = createSeededRandom(5);
    const seen = new Set(Array.from({ length: 200 }, () => random.pick(["a", "b", "c"])));
    expect([...seen].sort()).toEqual(["a", "b", "c"]);
    expect(() => random.pick([])).toThrow(RangeError);
  });

  it("chooses weighted options in proportion and never picks a zero weight", () => {
    const random = createSeededRandom(19);
    const counts = { common: 0, rare: 0, never: 0 };
    for (let index = 0; index < 10000; index += 1) {
      counts[random.weighted([["common", 3], ["never", 0], ["rare", 1]] as const)] += 1;
    }
    expect(counts.never).toBe(0);
    expect(counts.common).toBeGreaterThan(7200);
    expect(counts.common).toBeLessThan(7800);
    expect(counts.common + counts.rare).toBe(10000);
    expect(() => random.weighted([])).toThrow(RangeError);
    expect(() => random.weighted([["a", 0]])).toThrow(RangeError);
    expect(() => random.weighted([["a", -1], ["b", 2]])).toThrow(RangeError);
  });

  it("samples different items without changing the input", () => {
    const random = createSeededRandom(23);
    const items = ["a", "b", "c", "d", "e"];
    const sample = random.sample(items, 3);
    expect(sample).toHaveLength(3);
    expect(new Set(sample).size).toBe(3);
    expect(sample.every((item) => items.includes(item))).toBe(true);
    expect(items).toEqual(["a", "b", "c", "d", "e"]);
    expect(random.sample(items, 0)).toEqual([]);
    expect(random.sample(items, 99).sort()).toEqual(items);
    expect(() => random.sample(items, -1)).toThrow(RangeError);
  });
});

describe("seedFrom", () => {
  it("matches the published FNV-1a values for an empty text and for the letter a", () => {
    expect(seedFrom("")).toBe(0x811c9dc5);
    expect(seedFrom("a")).toBe(0xe40c292c);
  });

  it("gives each named case its own stable seed", () => {
    expect(seedFrom(20261224, "DINNER", 17)).toBe(seedFrom(20261224, "DINNER", 17));
    expect(seedFrom(20261224, "DINNER", 17)).toBe(1743132666);
    const seeds = ["DINNER", "HOTPOT", "BBQ"].flatMap((format) =>
      Array.from({ length: 100 }, (_, index) => seedFrom(20261224, format, index))
    );
    expect(new Set(seeds).size).toBe(seeds.length);
    expect(seeds.every((seed) => Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff)).toBe(true);
  });
});
