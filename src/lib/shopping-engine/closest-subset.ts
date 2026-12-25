/**
 * Picking the items whose costs add up closest to a wanted amount.
 *
 * The shopping split meets this question in three places: what one volunteer
 * should take to use their limit as fully as possible, whether two volunteers can
 * hold a set of items between them, and how two volunteers should divide their
 * items so both end near their fair shares. Each time the answer is a set of costs
 * whose sum is inside a range and as close as possible to a target.
 *
 * Trying every set of n items takes 2^n steps. This uses "meet in the middle":
 * the items are cut into two halves, the sum of every set in each half is listed
 * (2^(n/2) sums per half), the second list is sorted, and for each sum of the
 * first half the best partner in the second half is found by binary search. For
 * 16 items that is 2 x 256 sums where trying everything would need 65,536.
 */

/** More items than this are refused: each half would need more than 32,768 sums. */
export const CLOSEST_SUBSET_ITEM_LIMIT = 30;

type HalfSums = { cents: Float64Array; sizes: Uint8Array };

/**
 * The sum and the size of every set of costs[from] to costs[to - 1].
 * Set number s holds costs[from + i] exactly when bit i of s is 1.
 */
function everySetOf(costs: readonly number[], from: number, to: number): HalfSums {
  const setCount = 2 ** (to - from);
  const cents = new Float64Array(setCount);
  const sizes = new Uint8Array(setCount);
  for (let set = 1; set < setCount; set += 1) {
    const lowestBit = set & -set;
    const withoutIt = set ^ lowestBit;
    cents[set] = cents[withoutIt] + costs[from + 31 - Math.clz32(lowestBit)];
    sizes[set] = sizes[withoutIt] + 1;
  }
  return { cents, sizes };
}

/**
 * Among the sets of `costs` whose sum is at least `min` and at most `max`, and
 * that hold exactly `size` items when a size is given, finds the one whose sum is
 * closest to `target`.
 *
 * Returns one true or false per cost (true = picked), or undefined when no set
 * qualifies. Of two sets equally close to the target, the one found first is
 * returned; the search order is fixed, so the same input always gives the same set.
 * Costs must be finite numbers.
 */
export function closestSubset(costs: readonly number[], target: number, min: number, max: number, size?: number): boolean[] | undefined {
  if (costs.length > CLOSEST_SUBSET_ITEM_LIMIT) {
    throw new RangeError(`closestSubset takes at most ${CLOSEST_SUBSET_ITEM_LIMIT} costs; received ${costs.length}.`);
  }
  if (size !== undefined && (!Number.isInteger(size) || size < 0 || size > costs.length)) {
    return undefined;
  }
  const middle = costs.length >> 1;
  const first = everySetOf(costs, 0, middle);
  const second = everySetOf(costs, middle, costs.length);

  // The second half sorted by sum. With a fixed size its sets are grouped by their own size first,
  // because a set of the first half with k items needs a partner with exactly size - k items.
  const groupOf = (set: number) => (size === undefined ? 0 : second.sizes[set]);
  const sorted = Uint32Array.from(second.cents.keys()).sort((a, b) => groupOf(a) - groupOf(b) || second.cents[a] - second.cents[b] || a - b);
  const groupCount = size === undefined ? 1 : costs.length - middle + 1;
  // Group g sits in sorted[groupStart[g]] to sorted[groupStart[g + 1] - 1].
  const groupStart = new Array<number>(groupCount + 1).fill(0);
  for (const set of sorted) {
    groupStart[groupOf(set) + 1] += 1;
  }
  for (let group = 0; group < groupCount; group += 1) {
    groupStart[group + 1] += groupStart[group];
  }

  let best: { distance: number; firstSet: number; secondSet: number } | undefined;
  for (let set = 0; set < first.cents.length; set += 1) {
    const group = size === undefined ? 0 : size - first.sizes[set];
    if (group < 0 || group >= groupCount) {
      continue;
    }
    const from = groupStart[group];
    const to = groupStart[group + 1];
    const sum = first.cents[set];
    // The partner sum that would hit the target, moved into the allowed range if it lies outside.
    const wanted = Math.min(Math.max(target - sum, min - sum), max - sum);
    // Binary search: the first partner whose sum is at least `wanted`.
    let low = from;
    let high = to;
    while (low < high) {
      const half = (low + high) >> 1;
      if (second.cents[sorted[half]] < wanted) {
        low = half + 1;
      } else {
        high = half;
      }
    }
    // The best partner is that one or the one just before it; nothing further away can be closer.
    for (const position of [low - 1, low]) {
      if (position < from || position >= to) {
        continue;
      }
      const total = sum + second.cents[sorted[position]];
      if (total < min || total > max) {
        continue;
      }
      const distance = Math.abs(total - target);
      if (best === undefined || distance < best.distance) {
        best = { distance, firstSet: set, secondSet: sorted[position] };
      }
    }
  }
  if (best === undefined) {
    return undefined;
  }
  const { firstSet, secondSet } = best;
  return costs.map((_cost, index) => ((index < middle ? firstSet >> index : secondSet >> (index - middle)) & 1) === 1);
}
