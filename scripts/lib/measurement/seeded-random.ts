/**
 * A small random source that always gives the same values for the same seed.
 *
 * Math.random cannot be seeded, so a measurement built on it could never be
 * repeated. Everything the measuring script draws at random comes from here.
 */
export type SeededRandom = {
  /** A number from 0 (included) up to 1 (not included). */
  next(): number;
  /** A whole number from min to max, both included. */
  int(min: number, max: number): number;
  /** True with the given probability (0 = never, 1 = always). */
  chance(probability: number): boolean;
  /** One item; every item is equally likely. */
  pick<T>(items: readonly T[]): T;
  /** One item; an item with twice the weight is twice as likely. */
  weighted<T>(options: ReadonlyArray<readonly [T, number]>): T;
  /** Up to `count` different items, in random order. The input is not changed. */
  sample<T>(items: readonly T[], count: number): T[];
};

/**
 * Turns any mix of text and numbers into one 32-bit seed (FNV-1a hash).
 * It lets every measured case have its own seed, such as
 * seedFrom(20261224, "DINNER", 17), so adding cases never changes earlier ones.
 */
export function seedFrom(...parts: Array<string | number>): number {
  const text = parts.join(":");
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  }
  return hash >>> 0;
}

/** The mulberry32 generator: 32 bits of state, one multiply-and-mix step per value. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

export function createSeededRandom(seed: number | string): SeededRandom {
  const next = mulberry32(typeof seed === "number" ? seed : seedFrom(seed));

  function int(min: number, max: number): number {
    if (!Number.isInteger(min) || !Number.isInteger(max) || min > max) {
      throw new RangeError(`int(${min}, ${max}) needs whole numbers with min <= max.`);
    }
    return min + Math.floor(next() * (max - min + 1));
  }

  function pick<T>(items: readonly T[]): T {
    if (items.length === 0) {
      throw new RangeError("pick() needs at least one item.");
    }
    return items[int(0, items.length - 1)];
  }

  function weighted<T>(options: ReadonlyArray<readonly [T, number]>): T {
    const total = options.reduce((sum, [, weight]) => sum + weight, 0);
    if (options.length === 0 || options.some(([, weight]) => !(weight >= 0)) || !(total > 0)) {
      throw new RangeError("weighted() needs weights of 0 or more, with at least one above 0.");
    }
    let remaining = next() * total;
    for (const [value, weight] of options) {
      if (weight > 0 && remaining < weight) {
        return value;
      }
      remaining -= weight;
    }
    // Rounding can leave a sliver past the last weight; give it to the last possible item.
    return options.filter(([, weight]) => weight > 0).at(-1)![0];
  }

  function sample<T>(items: readonly T[], count: number): T[] {
    if (!Number.isInteger(count) || count < 0) {
      throw new RangeError(`sample() needs a whole count of 0 or more, received ${count}.`);
    }
    const pool = [...items];
    const size = Math.min(count, pool.length);
    for (let index = 0; index < size; index += 1) {
      const swapWith = int(index, pool.length - 1);
      [pool[index], pool[swapWith]] = [pool[swapWith], pool[index]];
    }
    return pool.slice(0, size);
  }

  return { next, int, chance: (probability) => next() < probability, pick, weighted, sample };
}
