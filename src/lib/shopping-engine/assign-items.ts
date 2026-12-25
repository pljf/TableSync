import type { GeneratedShoppingItem, Guest } from "@/lib/domain";
import { closestSubset } from "./closest-subset";
import {
  compareSplitQuality,
  fairShares,
  isUsableCost,
  qualityOfPayments,
  volunteersOf,
  type SplitQuality,
  type Volunteer
} from "./fair-shares";

/**
 * Who buys which grocery item.
 *
 * The goal, in this order:
 *   1. as many items as possible have a shopper;
 *   2. then those items cover as many cents as possible;
 *   3. then every volunteer pays as close as possible to their fair share: equal
 *      dollars per volunteer, within each volunteer's limit (see fair-shares.ts).
 *
 * The rules: only guests who can bring groceries get items; nobody who gets an
 * item ends above their limit; an item without a usable cost stays unassigned;
 * claimed Potluck dishes (`initialCosts`) count toward what a guest pays; the
 * result does not depend on the order of the guests; the items come back in the
 * order given.
 *
 * Finding the best split is hard in general (splitting numbers evenly and packing
 * them under limits are both classic hard problems), so this does not try every
 * split. It builds four simple splits and improves each one until no step helps:
 *
 *   Starting points
 *     - the two tries of the greedy pass the app used before: the most expensive
 *       item first, to whoever pays the least so far, or to whoever has the least
 *       room left under their limit;
 *     - the largest number of cheapest items that can be packed;
 *     - the most expensive item first, to whoever is furthest below their fair share.
 *
 *   Steps, repeated in this order until none of them changes anything
 *     - place: a waiting item goes to a volunteer it fits;
 *     - re-pick: one volunteer's items and the waiting items are looked at together,
 *       and the volunteer takes the most items, then the most cents, that fit;
 *     - re-pack: two volunteers' items and the waiting items are looked at together,
 *       to see whether the two can hold more items between them;
 *     - re-divide: two volunteers divide the items they hold again, so that both
 *       end as close to their fair shares as possible.
 *
 * Re-pick, re-pack and re-divide each look for the set of costs closest to a
 * target, which closest-subset.ts answers exactly for up to POOL_LIMIT items.
 * Every step makes the split strictly better by the goal above, so the search
 * always ends, and the best of the four results is returned. Because the greedy
 * pass's own two tries are among the starting points, the result is never worse
 * than what the greedy pass returned.
 *
 * Amounts are whole cents, as the app stores them, and with whole cents every
 * comparison here is exact. Other amounts work too, but a limit is then only kept
 * up to the rounding of the last digit.
 */

/** A step looks at no more than this many items at once: the cheapest ones, when there are more. */
export const POOL_LIMIT = 16;

/** No list needs anywhere near this many improvement rounds. The limit only guarantees an end. */
const ROUND_LIMIT = 1000;

const WAITING = -1;

export const startingPoints = ["lowest payment first", "least room first", "cheapest items first", "toward fair shares"] as const;
export type StartingPoint = (typeof startingPoints)[number];

/** What the search did, for tests and measurements. */
export type ShoppingSplitStats = {
  /** The starting point that led to the returned split. Undefined when there was nothing to assign. */
  bestStart: StartingPoint | undefined;
  /** How many rounds of improvement changed something, over all four starting points. */
  improvementRounds: number;
  /** How many times the closest set of costs was searched for. */
  subsetSearches: number;
  /** True when a search was cut off by the round limit instead of ending by itself. */
  stoppedEarly: boolean;
};

/** An item with a usable cost. `index` is its place in the list that was passed in. */
type PricedItem = { index: number; cost: number };

/** Everything a step needs. `items` run from most to least expensive. */
type Problem = {
  items: PricedItem[];
  volunteers: Volunteer[];
  /** closestSubset, counted. */
  closest: typeof closestSubset;
};

/**
 * A split being built. shopper[i] is the place in `volunteers` of whoever buys
 * items[i], or WAITING. paid[v] is what volunteer v pays, claimed dishes included.
 */
type Split = { shopper: number[]; paid: number[] };

function emptySplit({ items, volunteers }: Problem): Split {
  return { shopper: items.map(() => WAITING), paid: volunteers.map((volunteer) => volunteer.startCents) };
}

function give({ items }: Problem, split: Split, item: number, volunteer: number): void {
  split.shopper[item] = volunteer;
  split.paid[volunteer] += items[item].cost;
}

function fits({ items, volunteers }: Problem, split: Split, item: number, volunteer: number): boolean {
  return split.paid[volunteer] + items[item].cost <= volunteers[volunteer].limitCents;
}

/** How much more a volunteer can pay before reaching their limit. */
function roomOf({ volunteers }: Problem, split: Split, volunteer: number): number {
  return volunteers[volunteer].limitCents - split.paid[volunteer];
}

/** A volunteer with a limit who can still be given something. Without a limit, everything fits anyway. */
function hasLimitWithRoom({ volunteers }: Problem, volunteer: number): boolean {
  return volunteers[volunteer].limitCents !== Infinity && volunteers[volunteer].startCents <= volunteers[volunteer].limitCents;
}

function sumOfPicked(costs: readonly number[], picked: readonly boolean[]): number {
  return costs.reduce((sum, cost, index) => sum + (picked[index] ? cost : 0), 0);
}

/**
 * What a volunteer pays for the items they hold, added up in one fixed order.
 * The same items therefore always give exactly the same amount, however the
 * split got there. With whole cents every order gives the same sum anyway; this
 * only matters for amounts that are not whole cents.
 */
function paymentOf(problem: Problem, shopper: readonly number[], volunteer: number): number {
  let paid = problem.volunteers[volunteer].startCents;
  shopper.forEach((owner, item) => {
    if (owner === volunteer) {
      paid += problem.items[item].cost;
    }
  });
  return paid;
}

function recountPayments(problem: Problem, split: Split): void {
  split.paid = problem.volunteers.map((_volunteer, volunteer) => paymentOf(problem, split.shopper, volunteer));
}

/**
 * One try of the greedy pass, exactly as the app worked before. Items are taken
 * in `sequence`; each goes to the volunteer who pays the least so far among those
 * it fits, or, with `leastRoomFirst`, to the one with the least room left.
 * Ties go to the earlier volunteer, and volunteers are ordered by id.
 */
function greedyStart(problem: Problem, sequence: readonly number[], leastRoomFirst: boolean): Split {
  const split = emptySplit(problem);
  for (const item of sequence) {
    let pick = WAITING;
    for (let candidate = 0; candidate < problem.volunteers.length; candidate += 1) {
      if (!fits(problem, split, item, candidate)) {
        continue;
      }
      if (pick === WAITING) {
        pick = candidate;
        continue;
      }
      if (leastRoomFirst) {
        const room = roomOf(problem, split, candidate);
        const roomOfPick = roomOf(problem, split, pick);
        if (room !== roomOfPick) {
          pick = room < roomOfPick ? candidate : pick;
          continue;
        }
      }
      if (split.paid[candidate] < split.paid[pick]) {
        pick = candidate;
      }
    }
    if (pick !== WAITING) {
      give(problem, split, item, pick);
    }
  }
  return split;
}

/**
 * The most items first: the largest number of cheapest items that this simple
 * packing manages to place. The chosen items are packed from the most expensive
 * down, each where it leaves the least room.
 */
function cheapestItemsStart(problem: Problem): Split {
  for (let keep = problem.items.length; keep > 0; keep -= 1) {
    const split = emptySplit(problem);
    let packed = true;
    for (let item = problem.items.length - keep; item < problem.items.length && packed; item += 1) {
      let pick = WAITING;
      for (let candidate = 0; candidate < problem.volunteers.length; candidate += 1) {
        if (!fits(problem, split, item, candidate)) {
          continue;
        }
        const room = roomOf(problem, split, candidate);
        if (pick === WAITING || room < roomOf(problem, split, pick) || (room === roomOf(problem, split, pick) && split.paid[candidate] < split.paid[pick])) {
          pick = candidate;
        }
      }
      if (pick === WAITING) {
        packed = false;
      } else {
        give(problem, split, item, pick);
      }
    }
    if (packed) {
      return split;
    }
  }
  return emptySplit(problem);
}

/** Fairness first: the most expensive item first, to whoever is furthest below their fair share of everything. */
function fairShareStart(problem: Problem): Split {
  const split = emptySplit(problem);
  const everything = split.paid.reduce((sum, paid) => sum + paid, 0) + problem.items.reduce((sum, item) => sum + item.cost, 0);
  const mostPossible = problem.volunteers.reduce((sum, volunteer) => sum + Math.max(volunteer.limitCents, volunteer.startCents), 0);
  const { scale, scaledShares } = fairShares(problem.volunteers, Math.min(everything, mostPossible));
  const missing = (volunteer: number) => scaledShares[volunteer] - scale * split.paid[volunteer];
  for (let item = 0; item < problem.items.length; item += 1) {
    let pick = WAITING;
    for (let candidate = 0; candidate < problem.volunteers.length; candidate += 1) {
      if (fits(problem, split, item, candidate) && (pick === WAITING || missing(candidate) > missing(pick))) {
        pick = candidate;
      }
    }
    if (pick !== WAITING) {
      give(problem, split, item, pick);
    }
  }
  return split;
}

/** Place: every waiting item that fits somebody goes to the volunteer it leaves the least room. One more item placed each time. */
function placeWaiting(problem: Problem, split: Split): boolean {
  let changed = false;
  for (let item = 0; item < problem.items.length; item += 1) {
    if (split.shopper[item] !== WAITING) {
      continue;
    }
    let pick = WAITING;
    for (let candidate = 0; candidate < problem.volunteers.length; candidate += 1) {
      if (fits(problem, split, item, candidate) && (pick === WAITING || roomOf(problem, split, candidate) < roomOf(problem, split, pick))) {
        pick = candidate;
      }
    }
    if (pick !== WAITING) {
      give(problem, split, item, pick);
      changed = true;
    }
  }
  return changed;
}

/**
 * Re-pick: one volunteer's items and the waiting items, looked at together.
 * The volunteer takes the most of them that fit, and of all sets of that size the
 * one worth the most. It can swap a placed item for a waiting one, or two for two,
 * which placing one item at a time never does.
 */
function repickOne(problem: Problem, split: Split): boolean {
  let changed = false;
  for (let volunteer = 0; volunteer < problem.volunteers.length; volunteer += 1) {
    if (!hasLimitWithRoom(problem, volunteer) || !split.shopper.includes(WAITING)) {
      continue;
    }
    // Items run from most to least expensive, so the end of the list holds the cheapest.
    const pool = problem.items.map((_item, item) => item)
      .filter((item) => split.shopper[item] === volunteer || split.shopper[item] === WAITING)
      .slice(-POOL_LIMIT);
    const costs = pool.map((item) => problem.items[item].cost);
    const held = pool.map((item) => split.shopper[item] === volunteer);
    const heldCount = held.filter(Boolean).length;
    const heldCents = sumOfPicked(costs, held);
    const space = problem.volunteers[volunteer].limitCents - (split.paid[volunteer] - heldCents);

    // The most items that fit: keep adding the cheapest one.
    let most = 0;
    for (let next = costs.length - 1, used = 0; next >= 0 && used + costs[next] <= space; next -= 1) {
      used += costs[next];
      most += 1;
    }
    // Of all sets with that many items, the one that fills the space best.
    const picked = problem.closest(costs, space, 0, space, most);
    if (!picked) {
      continue;
    }
    const cents = sumOfPicked(costs, picked);
    if (most > heldCount || (most === heldCount && cents > heldCents)) {
      split.paid[volunteer] += cents - heldCents;
      pool.forEach((item, place) => {
        split.shopper[item] = picked[place] ? volunteer : WAITING;
      });
      changed = true;
    }
  }
  return changed;
}

/**
 * Re-pack: two volunteers' items and the waiting items, looked at together.
 * If the cheapest n of them can be divided between the two, so can the cheapest
 * n - 1, so the largest n is found by halving the range. Only a larger number of
 * items is accepted; which items and how fair is left to the other steps.
 */
function repackTwo(problem: Problem, split: Split): boolean {
  let changed = false;
  for (let first = 0; first < problem.volunteers.length; first += 1) {
    for (let second = first + 1; second < problem.volunteers.length; second += 1) {
      if (!hasLimitWithRoom(problem, first) || !hasLimitWithRoom(problem, second) || !split.shopper.includes(WAITING)) {
        continue;
      }
      const pool = problem.items.map((_item, item) => item)
        .filter((item) => split.shopper[item] === first || split.shopper[item] === second || split.shopper[item] === WAITING)
        .slice(-POOL_LIMIT);
      const costs = pool.map((item) => problem.items[item].cost);
      const heldCount = pool.filter((item) => split.shopper[item] !== WAITING).length;
      const spaceOf = (volunteer: number) =>
        problem.volunteers[volunteer].limitCents - (split.paid[volunteer] - sumOfPicked(costs, pool.map((item) => split.shopper[item] === volunteer)));
      const firstSpace = spaceOf(first);
      const secondSpace = spaceOf(second);

      // The cheapest `count` items of the pool, divided between the two; undefined when they do not fit.
      const divide = (count: number) => {
        const cheapest = costs.slice(costs.length - count);
        const sum = cheapest.reduce((total, cost) => total + cost, 0);
        if (sum > firstSpace + secondSpace) {
          return undefined;
        }
        // The first volunteer's part must leave no more than the second one's space, and fit their own.
        return problem.closest(cheapest, (sum - secondSpace + firstSpace) / 2, sum - secondSpace, firstSpace);
      };
      let fitsCount = heldCount;
      let tooMany = pool.length + 1;
      let division: boolean[] | undefined;
      while (tooMany - fitsCount > 1) {
        const count = (fitsCount + tooMany) >> 1;
        const picked = divide(count);
        if (picked) {
          fitsCount = count;
          division = picked;
        } else {
          tooMany = count;
        }
      }
      if (!division) {
        continue;
      }
      const toFirst = division;
      const firstKept = pool.length - fitsCount;
      split.paid[first] = problem.volunteers[first].limitCents - firstSpace;
      split.paid[second] = problem.volunteers[second].limitCents - secondSpace;
      pool.forEach((item, place) => {
        split.shopper[item] = WAITING;
        if (place >= firstKept) {
          give(problem, split, item, toFirst[place - firstKept] ? first : second);
        }
      });
      changed = true;
    }
  }
  return changed;
}

/**
 * Re-divide: two volunteers divide the items they hold again, so that both end as
 * close to their fair shares as possible. For two volunteers that is one amount:
 * what the first one should take. The best division is the set of their items
 * closest to that amount that still respects both limits. Nothing is placed or
 * removed, so the fair shares stay the same while this step runs.
 */
function redivideTwo(problem: Problem, split: Split): boolean {
  const { scale, scaledShares } = fairShares(problem.volunteers, split.paid.reduce((sum, paid) => sum + paid, 0));
  const squaredGap = (volunteer: number, paid: number) => (scale * paid - scaledShares[volunteer]) ** 2;
  let changed = false;
  for (let first = 0; first < problem.volunteers.length; first += 1) {
    for (let second = first + 1; second < problem.volunteers.length; second += 1) {
      // A free item changes nobody's payment, so it stays where it is.
      const pool = problem.items.map((_item, item) => item)
        .filter((item) => (split.shopper[item] === first || split.shopper[item] === second) && problem.items[item].cost > 0)
        .slice(-POOL_LIMIT);
      if (pool.length === 0) {
        continue;
      }
      const costs = pool.map((item) => problem.items[item].cost);
      const poolCents = costs.reduce((sum, cost) => sum + cost, 0);
      // What each pays apart from the items being divided.
      const firstBase = split.paid[first] - sumOfPicked(costs, pool.map((item) => split.shopper[item] === first));
      const secondBase = split.paid[second] - sumOfPicked(costs, pool.map((item) => split.shopper[item] === second));
      // The first volunteer's part that would put both at the same distance from their fair shares.
      const ideal = (scaledShares[first] - scaledShares[second]) / (2 * scale) + (secondBase + poolCents - firstBase) / 2;
      const picked = problem.closest(
        costs,
        ideal,
        poolCents - (problem.volunteers[second].limitCents - secondBase),
        problem.volunteers[first].limitCents - firstBase
      );
      const current = pool.map((item) => split.shopper[item]);
      if (!picked || picked.every((toFirst, place) => toFirst === (current[place] === first))) {
        continue;
      }
      // Try the new division, and keep it only if the two end strictly closer to their fair shares.
      // With whole cents both sides of the comparison are whole numbers, so "closer" is never a rounding effect.
      pool.forEach((item, place) => {
        split.shopper[item] = picked[place] ? first : second;
      });
      const firstPaid = paymentOf(problem, split.shopper, first);
      const secondPaid = paymentOf(problem, split.shopper, second);
      if (squaredGap(first, firstPaid) + squaredGap(second, secondPaid) < squaredGap(first, split.paid[first]) + squaredGap(second, split.paid[second])) {
        split.paid[first] = firstPaid;
        split.paid[second] = secondPaid;
        changed = true;
      } else {
        pool.forEach((item, place) => {
          split.shopper[item] = current[place];
        });
      }
    }
  }
  return changed;
}

function qualityOf(problem: Problem, split: Split): SplitQuality {
  let itemsPlaced = 0;
  let centsPlaced = 0;
  split.shopper.forEach((shopper, item) => {
    if (shopper !== WAITING) {
      itemsPlaced += 1;
      centsPlaced += problem.items[item].cost;
    }
  });
  return qualityOfPayments(problem.volunteers, split.paid, itemsPlaced, centsPlaced);
}

/** `assignShoppingItems` together with a count of what the search did. */
export function assignShoppingItemsWithStats(
  items: GeneratedShoppingItem[],
  guests: Guest[],
  initialCosts: Readonly<Record<string, number>> = {}
): { items: GeneratedShoppingItem[]; stats: ShoppingSplitStats } {
  const stats: ShoppingSplitStats = { bestStart: undefined, improvementRounds: 0, subsetSearches: 0, stoppedEarly: false };
  const volunteers = volunteersOf(guests, initialCosts);

  // The order the greedy pass has always taken items in: most expensive first, then by ingredient and unit.
  // It is reproduced with the very same comparison, so that its two tries start exactly where they used to.
  const inGreedyOrder: PricedItem[] = items
    .map((item, index) => ({ item, index }))
    .sort((a, b) =>
      (b.item.estimatedCostCents ?? 0) - (a.item.estimatedCostCents ?? 0) ||
      a.item.ingredient.id.localeCompare(b.item.ingredient.id) || a.item.unit.localeCompare(b.item.unit))
    .flatMap(({ item, index }) => (isUsableCost(item.estimatedCostCents) ? [{ index, cost: item.estimatedCostCents }] : []));
  // The same items strictly from most to least expensive, which the other steps rely on. Equal costs keep
  // their greedy order, so the two lists only differ when a cost that is not a number has disturbed the first.
  const priced = [...inGreedyOrder].sort((a, b) => b.cost - a.cost);
  const placeOf = new Map(priced.map((entry, place) => [entry, place]));
  const greedySequence = inGreedyOrder.map((entry) => placeOf.get(entry)!);

  const problem: Problem = {
    items: priced,
    volunteers,
    closest: (...question) => {
      stats.subsetSearches += 1;
      return closestSubset(...question);
    }
  };

  const shopperOf = new Array<string | undefined>(items.length).fill(undefined);
  if (priced.length > 0 && volunteers.length > 0) {
    const starts: Record<StartingPoint, () => Split> = {
      "lowest payment first": () => greedyStart(problem, greedySequence, false),
      "least room first": () => greedyStart(problem, greedySequence, true),
      "cheapest items first": () => cheapestItemsStart(problem),
      "toward fair shares": () => fairShareStart(problem)
    };
    let best: { split: Split; quality: SplitQuality } | undefined;
    for (const start of startingPoints) {
      const split = starts[start]();
      recountPayments(problem, split);
      let round = 0;
      // More items or more cents first; fairness only once nothing more can be placed.
      while (round < ROUND_LIMIT && (placeWaiting(problem, split) || repickOne(problem, split) || repackTwo(problem, split) || redivideTwo(problem, split))) {
        round += 1;
        recountPayments(problem, split);
      }
      stats.improvementRounds += round;
      stats.stoppedEarly ||= round === ROUND_LIMIT;
      const quality = qualityOf(problem, split);
      if (!best || compareSplitQuality(quality, best.quality) > 0) {
        best = { split, quality };
        stats.bestStart = start;
      }
    }
    best!.split.shopper.forEach((shopper, item) => {
      if (shopper !== WAITING) {
        shopperOf[priced[item].index] = volunteers[shopper].id;
      }
    });
  }
  return { items: items.map((item, index) => ({ ...item, assignedToGuestId: shopperOf[index] })), stats };
}

/**
 * Assigns each shopping item to a volunteer, or leaves it unassigned.
 * See the top of this file for the goal, the rules and the method.
 */
export function assignShoppingItems(
  items: GeneratedShoppingItem[],
  guests: Guest[],
  initialCosts: Readonly<Record<string, number>> = {}
): GeneratedShoppingItem[] {
  return assignShoppingItemsWithStats(items, guests, initialCosts).items;
}
