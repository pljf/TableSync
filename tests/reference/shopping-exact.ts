/**
 * The exact best shopping split, for small lists only. The app never uses it:
 * tests and the measuring script use it to see how far a fast method is from the
 * best possible answer.
 *
 * "Best" is the goal of the shopping split, in this order:
 *   1. the most items placed;
 *   2. then the most cents placed;
 *   3. then the smallest distance from the fair shares
 *      (see src/lib/shopping-engine/fair-shares.ts).
 * The rules are the same as for the app's split: only guests who can bring
 * groceries get items, nobody who gets an item ends above their limit, an item
 * without a usable cost stays unassigned, and claimed Potluck dishes count toward
 * what a guest pays.
 *
 * How it works: dynamic programming over sets of items. Volunteers are handled
 * one after another. For every set of items it remembers the best way to hand
 * exactly that set to the volunteers handled so far; the next volunteer then
 * takes every possible part of every set. With n items there are 2^n sets, and
 * "every part of every set" is 3^n pairs, so the work is about 3^n steps per
 * volunteer whatever the costs and limits are.
 *
 * "Small" therefore means at most 16 items with a usable cost: 3^16 is about
 * 43 million steps per volunteer, and each further item triples it.
 */
import type { GeneratedShoppingItem, Guest } from "@/lib/domain";
import { fairShares, isUsableCost, volunteersOf } from "@/lib/shopping-engine/fair-shares";

/** The most items with a usable cost that the exact solver accepts. */
export const EXACT_ITEM_LIMIT = 16;

/** True when the list is small enough for `assignShoppingItemsExactly`. */
export function isSmallEnoughForExact(items: ReadonlyArray<Pick<GeneratedShoppingItem, "estimatedCostCents">>): boolean {
  return items.filter((item) => isUsableCost(item.estimatedCostCents)).length <= EXACT_ITEM_LIMIT;
}

function sizeOf(set: number): number {
  let size = 0;
  for (let rest = set; rest !== 0; rest &= rest - 1) {
    size += 1;
  }
  return size;
}

/**
 * Same inputs and outputs as `assignShoppingItems`. Throws a RangeError when the
 * list has more than `EXACT_ITEM_LIMIT` items with a usable cost.
 */
export function assignShoppingItemsExactly(
  items: GeneratedShoppingItem[],
  guests: Guest[],
  initialCosts: Readonly<Record<string, number>> = {}
): GeneratedShoppingItem[] {
  const priced = items
    .map((item, index) => ({ index, cost: item.estimatedCostCents }))
    .filter((entry): entry is { index: number; cost: number } => isUsableCost(entry.cost));
  if (priced.length > EXACT_ITEM_LIMIT) {
    throw new RangeError(`The exact solver takes at most ${EXACT_ITEM_LIMIT} items with a usable cost; this list has ${priced.length}.`);
  }
  const volunteers = volunteersOf(guests, initialCosts);
  // A volunteer whose claimed dishes already exceed their limit cannot take anything, not even a free item.
  const holders = volunteers.map((_volunteer, index) => index).filter((index) => volunteers[index].startCents <= volunteers[index].limitCents);
  const shopperOf = new Array<string | undefined>(items.length).fill(undefined);

  if (priced.length > 0 && holders.length > 0) {
    // A set of items is a number whose bit i says whether priced[i] is in it.
    const setCount = 2 ** priced.length;
    const everything = setCount - 1;
    const centsOf = new Float64Array(setCount);
    for (let set = 1; set < setCount; set += 1) {
      const lowestBit = set & -set;
      centsOf[set] = centsOf[set ^ lowestBit] + priced[31 - Math.clz32(lowestBit)].cost;
    }
    const canTake = (volunteer: number, set: number) =>
      set === 0 || volunteers[volunteer].startCents + centsOf[set] <= volunteers[volunteer].limitCents;

    // Step 1: the most items, then the most cents, that can be placed at all.
    let mostItems = priced.length;
    let mostCents = centsOf[everything];
    if (!holders.some((index) => volunteers[index].limitCents === Infinity)) {
      // placeable[set] says whether the volunteers handled so far can take exactly this set between them.
      let placeable = new Uint8Array(setCount);
      placeable[0] = 1;
      for (const volunteer of holders) {
        const next = new Uint8Array(setCount);
        for (let set = 0; set < setCount; set += 1) {
          // Every part of `set`, from the whole set down to nothing.
          for (let part = set; ; part = (part - 1) & set) {
            if (placeable[set ^ part] === 1 && canTake(volunteer, part)) {
              next[set] = 1;
              break;
            }
            if (part === 0) {
              break;
            }
          }
        }
        placeable = next;
      }
      mostItems = 0;
      mostCents = 0;
      for (let set = 1; set < setCount; set += 1) {
        if (placeable[set] !== 1) {
          continue;
        }
        const size = sizeOf(set);
        if (size > mostItems || (size === mostItems && centsOf[set] > mostCents)) {
          mostItems = size;
          mostCents = centsOf[set];
        }
      }
    }
    const isBestPlacement = (set: number) => sizeOf(set) === mostItems && centsOf[set] === mostCents;

    // Step 2: among the placements with that many items and cents, the split closest to the fair shares.
    // Everyone's total is known now, so the fair shares are too.
    const totalCents = volunteers.reduce((sum, volunteer) => sum + volunteer.startCents, 0) + mostCents;
    const { scale, scaledShares } = fairShares(volunteers, totalCents);
    // closest[set]: the smallest sum of squared distances when the volunteers handled so far take exactly this set.
    let closest = new Float64Array(setCount).fill(Infinity);
    closest[0] = 0;
    const partTaken: Int32Array[] = [];
    holders.forEach((volunteer, position) => {
      const distance = new Float64Array(setCount);
      for (let set = 0; set < setCount; set += 1) {
        distance[set] = canTake(volunteer, set)
          ? (scale * (volunteers[volunteer].startCents + centsOf[set]) - scaledShares[volunteer]) ** 2
          : Infinity;
      }
      const next = new Float64Array(setCount).fill(Infinity);
      const taken = new Int32Array(setCount).fill(-1);
      const isLast = position === holders.length - 1;
      for (let set = 0; set < setCount; set += 1) {
        // After the last volunteer only the best placements matter.
        if (isLast && !isBestPlacement(set)) {
          continue;
        }
        let best = Infinity;
        let bestPart = -1;
        for (let part = set; ; part = (part - 1) & set) {
          const value = closest[set ^ part] + distance[part];
          if (value < best) {
            best = value;
            bestPart = part;
          }
          if (part === 0) {
            break;
          }
        }
        next[set] = best;
        taken[set] = bestPart;
      }
      partTaken.push(taken);
      closest = next;
    });

    let answer = -1;
    for (let set = 0; set < setCount; set += 1) {
      if (closest[set] !== Infinity && isBestPlacement(set) && (answer === -1 || closest[set] < closest[answer])) {
        answer = set;
      }
    }
    // Walk back from the last volunteer to see who took which part.
    for (let position = holders.length - 1, left = answer; position >= 0 && left > 0; position -= 1) {
      const part = partTaken[position][left];
      priced.forEach((entry, bit) => {
        if ((part & (1 << bit)) !== 0) {
          shopperOf[entry.index] = volunteers[holders[position]].id;
        }
      });
      left ^= part;
    }
  }
  return items.map((item, index) => ({ ...item, assignedToGuestId: shopperOf[index] }));
}
