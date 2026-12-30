import type { Dish, Guest, MenuPlanDish } from "@/lib/domain";
import { satisfactionScale } from "@/lib/menu-engine/guest-satisfaction";
import { DIVERSITY_WINDOW_POINTS, differenceSteps, type DifferenceStep } from "@/lib/menu-engine/menu-difference";
import {
  compareRanks,
  isBetterRank,
  scoreOfRank,
  type MenuRank,
  type RankedCandidate
} from "@/lib/menu-engine/plan-ranking";
import type { MenuSearchStats } from "@/lib/menu-engine/search-stats";

/** One part of a menu, filled from its own pool: "1 or 2 mains", "2 sides", "a drink". */
export type MenuSlot = {
  /** The dishes allowed here, in any order. */
  pool: Dish[];
  /** The fewest and the most dishes taken from the pool. */
  min: number;
  max: number;
  /** The course these dishes are served in. Two slots can fill one course, like Brunch's savory side and fruit side. */
  course: string;
  /** Servings for each dish of one choice, in the same order as the choice. */
  servings: (choice: Dish[]) => number[];
  /** A structure rule on this slot's choice, such as "a BBQ needs one plant-based main". */
  accepts?: (choice: Dish[]) => boolean;
};

/** A menu that was offered, as far as the next one is compared with it. */
type OfferedMenu = { dishes: MenuPlanDish[] };

export type MenuSearchProblem = {
  /** The slots in the order they are filled. */
  slots: MenuSlot[];
  guests: Guest[];
  /** What each guest thinks of a dish, from 0 (cannot eat) to 6 (likes): one number per guest, in the order of `guests`. */
  dishPoints: (dish: Dish) => ArrayLike<number>;
  /** Ids of the guests who can safely eat a dish. */
  safeGuestIds: (dish: Dish) => Iterable<string>;
  /** Every guest needs at least one safe dish from each group, for example a main and a side. */
  coverageGroups: Array<(dish: Dish) => boolean>;
  /** Infinity when the room has no budget. */
  budgetCents: number;
  /** True when a dish can sit in two pools and must not be served twice in one menu. */
  skipDishesAlreadyChosen?: boolean;
  /** Menus the group has already seen. They are not offered again, and new ones have to differ from them as well. */
  seenBefore?: OfferedMenu[];
  /** Turns a complete choice into the plan the app shows. selection[i] is what slot i received. */
  buildCandidate: (
    selection: Dish[][],
    details: { key: string; servings: number[][]; estimatedCostCents: number; score: number; rank: MenuRank }
  ) => RankedCandidate;
};

/** How many menus a group gets to choose from. */
export const MENUS_OFFERED = 3;

export type MenuSearchResult = {
  /** The menus to offer the group, best first. Each covers every guest and fits the budget. */
  offers: RankedCandidate[];
  /** True when there are menus that fit, but the group has seen every one of them. */
  allSeen?: boolean;
  /** The cheapest covering menu when none fits the budget (ties: the better rank, then met first). */
  closestOverBudget?: RankedCandidate;
};

export type MenuSearch = (problem: MenuSearchProblem, stats: MenuSearchStats) => MenuSearchResult;

export function scaledCost(dish: Dish, servings: number): number {
  return Math.round(dish.estimatedCostCents * (servings / dish.baseServings));
}

/** Every way to take `size` items from a list, in list order. */
export function combinations<T>(items: T[], size: number): T[][] {
  if (size === 0) {
    return [[]];
  }

  return items.flatMap((item, index) =>
    combinations(items.slice(index + 1), size - 1).map((rest) => [item, ...rest])
  );
}

/**
 * The order a slot's dishes are tried in: the dishes the group as a whole rates
 * highest first, then by id. It depends only on the dishes and the guests, never
 * on the order the catalog happens to list them in. Because the first menu found
 * wins a complete tie, this order is also the last tie-break of the ranking.
 */
export function inSearchOrder(pool: Dish[], dishPoints: (dish: Dish) => ArrayLike<number>): Dish[] {
  const total = new Map<Dish, number>();
  for (const dish of pool) {
    const points = dishPoints(dish);
    let sum = 0;
    for (let guest = 0; guest < points.length; guest += 1) {
      sum += points[guest];
    }
    total.set(dish, sum);
  }
  return [...pool].sort(
    (a, b) => (total.get(b) ?? 0) - (total.get(a) ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

/** A set of guests, one bit per guest, so "who is covered" takes a few machine operations. */
type GuestBits = Uint32Array;

function addInto(target: GuestBits, extra: GuestBits): void {
  for (let index = 0; index < target.length; index += 1) {
    target[index] |= extra[index];
  }
}

function uniteInto(target: GuestBits, a: GuestBits, b: GuestBits): void {
  for (let index = 0; index < target.length; index += 1) {
    target[index] = a[index] | b[index];
  }
}

function togetherAreEveryone(a: GuestBits, b: GuestBits, everyone: GuestBits): boolean {
  for (let index = 0; index < everyone.length; index += 1) {
    if ((a[index] | b[index]) >>> 0 !== everyone[index]) {
      return false;
    }
  }
  return true;
}

/** One way to fill one slot, with everything the search needs to know about it worked out once. */
type Choice = {
  dishes: Dish[];
  servings: number[];
  costCents: number;
  /** For each guest, the rating of the dish here they like best. */
  best: Uint8Array;
  /** The sum of `best` over all guests. */
  bestTotal: number;
  /** What these dishes add to the table appeal. */
  appeal: number;
  /** For each coverage group, the guests these dishes cover. */
  covered: GuestBits[];
  /** How often these dishes were offered: once for every earlier menu with the dish. Counted again before every next menu. */
  repeated: number;
};

/**
 * True when `a` can take the place of `b` in any menu without making it worse:
 * every guest likes it at least as much, it covers at least the same guests, it
 * suits the table at least as well, it repeats no more dishes, and it costs no more.
 */
function canReplace(a: Choice, b: Choice): boolean {
  if (a.costCents > b.costCents || a.repeated > b.repeated || a.appeal < b.appeal || a.bestTotal < b.bestTotal) {
    return false;
  }
  for (let guest = 0; guest < a.best.length; guest += 1) {
    if (a.best[guest] < b.best[guest]) {
      return false;
    }
  }
  for (let group = 0; group < a.covered.length; group += 1) {
    for (let index = 0; index < a.covered[group].length; index += 1) {
      if ((b.covered[group][index] & ~a.covered[group][index]) !== 0) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Leaves out every choice that another choice for the same slot can replace. A
 * menu with it can be turned into one that is at least as good, so the best menu
 * is found without it.
 *
 * Two choices can be worth exactly the same. Then the first one stays, because
 * the menu met first wins a complete tie. For the same reason a later choice
 * only pushes out an earlier one when it suits the table better, repeats fewer
 * dishes or is cheaper, which always shows in the rank of the whole menu.
 */
function withoutReplaceable(choices: Choice[]): Choice[] {
  let kept: Choice[] = [];
  for (const choice of choices) {
    if (kept.some((earlier) => canReplace(earlier, choice))) {
      continue;
    }
    kept = kept.filter((earlier) => {
      const shows =
        choice.appeal > earlier.appeal || choice.repeated < earlier.repeated || choice.costCents < earlier.costCents;
      return !(shows && canReplace(choice, earlier));
    });
    kept.push(choice);
  }
  return kept;
}

/**
 * Finds the menus to offer: the best one, then the best one that is a different
 * meal, then the best one that differs from both (see differenceSteps). Each of
 * them is found by branch and bound. When the group has already seen menus, all
 * three are looked for like the second and the third: as different as possible
 * from everything seen so far.
 *
 * A menu is ranked by whole numbers, most important first: the course points of
 * the least satisfied guest, the points of all guests together, how well the
 * whole table suits the group, how many dishes were offered before, and the cost
 * (see MenuRank).
 *
 * Before a search starts, every choice that another choice for the same slot can
 * replace is left out. Then menus are built slot by slot. Before going deeper, a
 * partly built menu is dropped when no way of finishing it could be the menu
 * looked for:
 *   - budget: even the cheapest remaining dishes would go over the budget;
 *   - coverage: the remaining slots cannot give some guest a safe dish they still need;
 *   - rank: even if every guest got their favourite dish in every remaining
 *     slot, the menu could not beat the best one found so far;
 *   - difference: it is too much like a menu already offered.
 * A dropped branch only holds menus that could not be the answer, so the result
 * is the same as trying every combination.
 *
 * A menu must be strictly better than the best one so far to replace it, so a
 * branch that can at best equal it is dropped as well. Equal menus are never
 * visited one by one.
 */
export function searchMenus(problem: MenuSearchProblem, stats: MenuSearchStats): MenuSearchResult {
  const { slots, guests, coverageGroups, budgetCents } = problem;
  const depth = slots.length;
  const guestCount = guests.length;
  const groupCount = coverageGroups.length;
  const wordCount = Math.max(1, Math.ceil(guestCount / 32));
  const guestPosition = new Map(guests.map((guest, index) => [guest.id, index]));
  const bitsOf = (guestIds: Iterable<string>): GuestBits => {
    const bits = new Uint32Array(wordCount);
    for (const guestId of guestIds) {
      const position = guestPosition.get(guestId);
      if (position !== undefined) {
        bits[position >>> 5] |= 1 << (position & 31);
      }
    }
    return bits;
  };
  const everyone = bitsOf(guests.map((guest) => guest.id));

  // Courses. A course filled by a single slot just adds that slot's points for each guest.
  // A course shared by several slots counts each guest's best dish across those slots.
  const courseNames = [...new Set(slots.map((slot) => slot.course))];
  const courseCount = courseNames.length;
  const courseOfSlot = slots.map((slot) => courseNames.indexOf(slot.course));
  const sharedCourses = courseNames
    .map((_, course) => course)
    .filter((course) => courseOfSlot.filter((other) => other === course).length > 1);
  const sharedCount = sharedCourses.length;
  /** For each slot: which shared course it fills, or -1 when it has its course to itself. */
  const sharedOfSlot = courseOfSlot.map((course) => sharedCourses.indexOf(course));

  // Work out each dish once.
  const dishFacts = new Map<Dish, { points: Uint8Array; appeal: number; safe: GuestBits; groups: boolean[] }>();
  const factsOf = (dish: Dish) => {
    let facts = dishFacts.get(dish);
    if (!facts) {
      const points = Uint8Array.from(problem.dishPoints(dish));
      let appeal = 0;
      for (let guest = 0; guest < guestCount; guest += 1) {
        appeal += points[guest] - satisfactionScale.canEat;
      }
      facts = {
        points,
        appeal,
        safe: bitsOf(problem.safeGuestIds(dish)),
        groups: coverageGroups.map((belongs) => belongs(dish))
      };
      dishFacts.set(dish, facts);
    }
    return facts;
  };

  // Work out each way of filling each slot once: smaller choices first, then in search order.
  // A choice that breaks the slot's own structure rule is never tried at all.
  const choicesBySlot: Choice[][] = slots.map((slot) => {
    const pool = inSearchOrder(slot.pool, (dish) => factsOf(dish).points);
    const choices: Choice[] = [];
    for (let size = slot.min; size <= slot.max; size += 1) {
      for (const dishes of combinations(pool, size)) {
        if (slot.accepts && !slot.accepts(dishes)) {
          continue;
        }
        const servings = slot.servings(dishes);
        const choice: Choice = {
          dishes,
          servings,
          costCents: 0,
          best: new Uint8Array(guestCount),
          bestTotal: 0,
          appeal: 0,
          covered: coverageGroups.map(() => new Uint32Array(wordCount)),
          repeated: 0
        };
        dishes.forEach((dish, index) => {
          const facts = factsOf(dish);
          choice.costCents += scaledCost(dish, servings[index]);
          choice.appeal += facts.appeal;
          for (let guest = 0; guest < guestCount; guest += 1) {
            if (facts.points[guest] > choice.best[guest]) {
              choice.best[guest] = facts.points[guest];
            }
          }
          for (let group = 0; group < groupCount; group += 1) {
            if (facts.groups[group]) {
              addInto(choice.covered[group], facts.safe);
            }
          }
        });
        for (let guest = 0; guest < guestCount; guest += 1) {
          choice.bestTotal += choice.best[guest];
        }
        choices.push(choice);
      }
    }
    return choices;
  });

  // What the slots from position i onward can add: at the very least and at the very most in
  // cost, and at the very most in covered guests, table appeal and course points.
  const cheapestRest: number[] = new Array(depth + 1).fill(0);
  const dearestRest: number[] = new Array(depth + 1).fill(0);
  const coverableLater: GuestBits[][] = Array.from({ length: depth + 1 }, () => coverageGroups.map(() => new Uint32Array(wordCount)));
  const appealRest: number[] = new Array(depth + 1).fill(0);
  /** Slots with a course to themselves: the most points each guest could still get from them. */
  const pointsRest: Int16Array[] = Array.from({ length: depth + 1 }, () => new Int16Array(guestCount));
  /** The same slots: the most points all guests together could still get, one choice per slot. */
  const totalRest: number[] = new Array(depth + 1).fill(0);
  /** Shared courses: the best rating each guest could still get from the slots left in that course. */
  const sharedRest: Uint8Array[][] = Array.from({ length: depth + 1 }, () =>
    sharedCourses.map(() => new Uint8Array(guestCount))
  );
  for (let index = depth - 1; index >= 0; index -= 1) {
    let cheapest = Number.POSITIVE_INFINITY;
    let dearest = Number.NEGATIVE_INFINITY;
    let mostAppeal = Number.NEGATIVE_INFINITY;
    let mostTotal = 0;
    const mostPerGuest = new Uint8Array(guestCount);
    for (let group = 0; group < groupCount; group += 1) {
      coverableLater[index][group].set(coverableLater[index + 1][group]);
    }
    for (const choice of choicesBySlot[index]) {
      cheapest = Math.min(cheapest, choice.costCents);
      dearest = Math.max(dearest, choice.costCents);
      mostAppeal = Math.max(mostAppeal, choice.appeal);
      mostTotal = Math.max(mostTotal, choice.bestTotal);
      for (let guest = 0; guest < guestCount; guest += 1) {
        if (choice.best[guest] > mostPerGuest[guest]) {
          mostPerGuest[guest] = choice.best[guest];
        }
      }
      for (let group = 0; group < groupCount; group += 1) {
        addInto(coverableLater[index][group], choice.covered[group]);
      }
    }
    cheapestRest[index] = cheapestRest[index + 1] + cheapest;
    dearestRest[index] = dearestRest[index + 1] + dearest;
    appealRest[index] = appealRest[index + 1] + (choicesBySlot[index].length > 0 ? mostAppeal : 0);
    pointsRest[index].set(pointsRest[index + 1]);
    totalRest[index] = totalRest[index + 1];
    for (let shared = 0; shared < sharedCount; shared += 1) {
      sharedRest[index][shared].set(sharedRest[index + 1][shared]);
    }
    const shared = sharedOfSlot[index];
    if (shared === -1) {
      for (let guest = 0; guest < guestCount; guest += 1) {
        pointsRest[index][guest] += mostPerGuest[guest];
      }
      totalRest[index] += mostTotal;
    } else {
      const row = sharedRest[index][shared];
      for (let guest = 0; guest < guestCount; guest += 1) {
        if (mostPerGuest[guest] > row[guest]) {
          row[guest] = mostPerGuest[guest];
        }
      }
    }
  }

  // One set of buffers per depth, so going deeper never allocates. Position i holds what the slots
  // before i add up to.
  const coveredAt: GuestBits[][] = Array.from({ length: depth + 1 }, () => coverageGroups.map(() => new Uint32Array(wordCount)));
  /** Each guest's course points from the slots filled so far. */
  const pointsAt: Int16Array[] = Array.from({ length: depth + 1 }, () => new Int16Array(guestCount));
  /** Shared courses: each guest's best rating so far. */
  const sharedAt: Uint8Array[][] = Array.from({ length: depth + 1 }, () =>
    sharedCourses.map(() => new Uint8Array(guestCount))
  );
  const totalsAt = Array.from({ length: depth + 1 }, () => ({
    totalPoints: 0,
    tableAppeal: 0,
    repeatedDishes: 0,
    costCents: 0
  }));
  const chosen: Choice[] = new Array(depth);
  const chosenIds = new Set<string>();

  const coversEveryone = (slotIndex: number): boolean => {
    for (let group = 0; group < groupCount; group += 1) {
      if (!togetherAreEveryone(coveredAt[slotIndex][group], coverableLater[slotIndex][group], everyone)) {
        return false;
      }
    }
    return true;
  };

  /** The fewest repeated dishes the slots from position i onward can add. */
  const repeatedRest: number[] = new Array(depth + 1).fill(0);

  /**
   * The best each rank number could still become from here: every guest gets
   * their favourite dish in every remaining slot (for the least satisfied
   * guest), and every remaining slot gets its best, its most appealing, its
   * newest and its cheapest choice (for the others). None of them is ever too
   * strict, so cutting on them is safe. With no slots left they are the menu's
   * own numbers. One object is used again and again, so looking never allocates.
   */
  const ceiling: MenuRank = { lowestPoints: 0, totalPoints: 0, tableAppeal: 0, repeatedDishes: 0, costCents: 0 };
  const findCeiling = (slotIndex: number): void => {
    const sofar = totalsAt[slotIndex];
    const points = pointsAt[slotIndex];
    const rest = pointsRest[slotIndex];
    let lowest = Number.POSITIVE_INFINITY;
    let total = sofar.totalPoints + totalRest[slotIndex];
    for (let guest = 0; guest < guestCount; guest += 1) {
      let reachable = points[guest] + rest[guest];
      for (let shared = 0; shared < sharedCount; shared += 1) {
        const extra = sharedRest[slotIndex][shared][guest] - sharedAt[slotIndex][shared][guest];
        if (extra > 0) {
          reachable += extra;
          total += extra;
        }
      }
      if (reachable < lowest) {
        lowest = reachable;
      }
    }
    ceiling.lowestPoints = guestCount === 0 ? 0 : lowest;
    ceiling.totalPoints = total;
    ceiling.tableAppeal = sofar.tableAppeal + appealRest[slotIndex];
    ceiling.repeatedDishes = sofar.repeatedDishes + repeatedRest[slotIndex];
    ceiling.costCents = sofar.costCents + cheapestRest[slotIndex];
  };

  /** The key that identifies a set of dishes: their ids in sorted order. */
  const keyOf = (choices: Choice[]): string => {
    const ids: string[] = [];
    for (const choice of choices) {
      for (const dish of choice.dishes) {
        ids.push(dish.id);
      }
    }
    return ids.sort().join("|");
  };

  const buildChosen = (choices: Choice[], rank: MenuRank): RankedCandidate =>
    problem.buildCandidate(
      choices.map((choice) => choice.dishes),
      {
        key: keyOf(choices),
        servings: choices.map((choice) => choice.servings),
        estimatedCostCents: rank.costCents,
        score: scoreOfRank(rank, guestCount, courseCount),
        rank
      }
    );

  /**
   * Fills the slots from `slotIndex` on, in order, with the choices to try, and
   * skips every branch `cutBranch` rejects. When it asks about slot i, `chosen`
   * and the buffers at position i hold what the slots before i received.
   */
  const explore = (
    choicesToTry: Choice[][],
    slotIndex: number,
    visitMenu: () => void,
    cutBranch: (slotIndex: number) => boolean
  ): void => {
    if (slotIndex === depth) {
      stats.combinationsChecked += 1;
      visitMenu();
      return;
    }
    const next = slotIndex + 1;
    const sofar = totalsAt[slotIndex];
    const nextTotals = totalsAt[next];
    const shared = sharedOfSlot[slotIndex];
    const points = pointsAt[slotIndex];
    const nextPoints = pointsAt[next];
    for (const choice of choicesToTry[slotIndex]) {
      if (problem.skipDishesAlreadyChosen && choice.dishes.some((dish) => chosenIds.has(dish.id))) {
        continue;
      }
      for (let group = 0; group < groupCount; group += 1) {
        uniteInto(coveredAt[next][group], coveredAt[slotIndex][group], choice.covered[group]);
      }
      let nextTotal = sofar.totalPoints;
      for (let other = 0; other < sharedCount; other += 1) {
        sharedAt[next][other].set(sharedAt[slotIndex][other]);
      }
      if (shared === -1) {
        for (let guest = 0; guest < guestCount; guest += 1) {
          nextPoints[guest] = points[guest] + choice.best[guest];
        }
        nextTotal += choice.bestTotal;
      } else {
        const row = sharedAt[next][shared];
        for (let guest = 0; guest < guestCount; guest += 1) {
          const had = row[guest];
          const now = choice.best[guest] > had ? choice.best[guest] : had;
          row[guest] = now;
          nextPoints[guest] = points[guest] + now - had;
          nextTotal += now - had;
        }
      }
      nextTotals.totalPoints = nextTotal;
      nextTotals.tableAppeal = sofar.tableAppeal + choice.appeal;
      nextTotals.repeatedDishes = sofar.repeatedDishes + choice.repeated;
      nextTotals.costCents = sofar.costCents + choice.costCents;
      chosen[slotIndex] = choice;
      if (cutBranch(next)) {
        continue;
      }
      if (problem.skipDishesAlreadyChosen) {
        choice.dishes.forEach((dish) => chosenIds.add(dish.id));
      }
      explore(choicesToTry, next, visitMenu, cutBranch);
      if (problem.skipDishesAlreadyChosen) {
        choice.dishes.forEach((dish) => chosenIds.delete(dish.id));
      }
    }
  };

  type Found = { rank: MenuRank; choices: Choice[] };

  // A slot that shares a dish with another slot keeps all its choices, because a replacement could
  // serve that dish twice.
  const poolIds = slots.map((slot) => new Set(slot.pool.map((dish) => dish.id)));
  const sharesDishes = slots.map((slot, index) =>
    poolIds.some((ids, other) => other !== index && slot.pool.some((dish) => ids.has(dish.id)))
  );
  const usefulOf = (choices: Choice[], slotIndex: number): Choice[] =>
    sharesDishes[slotIndex] ? choices : withoutReplaceable(choices);
  let usefulChoices = choicesBySlot.map(usefulOf);

  /** Counts how often the dishes of every choice were already offered, before looking for the next menu. */
  const countRepeated = (offered: OfferedMenu[]): void => {
    const timesOffered = new Map<string, number>();
    for (const { dish } of offered.flatMap((menu) => menu.dishes)) {
      timesOffered.set(dish.id, (timesOffered.get(dish.id) ?? 0) + 1);
    }
    for (let index = depth - 1; index >= 0; index -= 1) {
      let fewest = Number.POSITIVE_INFINITY;
      for (const choice of choicesBySlot[index]) {
        choice.repeated = choice.dishes.reduce((sum, dish) => sum + (timesOffered.get(dish.id) ?? 0), 0);
        fewest = Math.min(fewest, choice.repeated);
      }
      repeatedRest[index] = repeatedRest[index + 1] + fewest;
    }
    usefulChoices = choicesBySlot.map(usefulOf);
  };

  /**
   * The best menu that covers everyone and fits the budget. With a step, only
   * menus that are as different from the ones already offered as it asks for,
   * and that give the least satisfied guest at least `fewestPoints`.
   */
  const findBest = (
    offered: OfferedMenu[] = [],
    step?: DifferenceStep,
    fewestPoints = Number.NEGATIVE_INFINITY
  ): RankedCandidate | undefined => {
    const offeredDishIds = offered.map(
      ({ dishes }) => new Set(dishes.filter(({ dish }) => step?.looksAt(dish)).map(({ dish }) => dish.id))
    );
    const isTooSimilar = (choices: Choice[]): boolean =>
      step !== undefined &&
      !step.isDifferentEnough(
        choices.flatMap((choice) => choice.dishes.filter(step.looksAt).map((dish) => dish.id)),
        offeredDishIds
      );

    // The slots that can hold a dish this step looks at. When it is a single slot, the choices that are
    // too similar are left out before the search. When it is more than one, the difference is known as
    // soon as the last of them is filled, and all their choices are tried.
    const comparedSlots = slots.flatMap((slot, index) => (step && slot.pool.some(step.looksAt) ? [index] : []));
    const filledWhenKnown = comparedSlots.length === 1 ? undefined : (comparedSlots.at(-1) ?? 0) + 1;
    const choicesToTry = choicesBySlot.map((choices, index) => {
      if (!comparedSlots.includes(index)) {
        return usefulChoices[index];
      }
      if (comparedSlots.length > 1) {
        return choices;
      }
      const different = choices.filter((choice) => !isTooSimilar([choice]));
      stats.branchesCut.similar += choices.length - different.length;
      return usefulOf(different, index);
    });

    let best: Found | undefined;
    const canBeTheBest = () => ceiling.lowestPoints >= fewestPoints && (!best || isBetterRank(ceiling, best.rank));
    explore(
      choicesToTry,
      0,
      () => {
        findCeiling(depth);
        if (canBeTheBest()) {
          best = { rank: { ...ceiling }, choices: [...chosen] };
        }
      },
      (slotIndex) => {
        if (totalsAt[slotIndex].costCents + cheapestRest[slotIndex] > budgetCents) {
          stats.branchesCut.budget += 1;
          return true;
        }
        if (!coversEveryone(slotIndex)) {
          stats.branchesCut.coverage += 1;
          return true;
        }
        if (slotIndex < depth) {
          findCeiling(slotIndex);
          if (!canBeTheBest()) {
            stats.branchesCut.score += 1;
            return true;
          }
        }
        if (slotIndex === filledWhenKnown && isTooSimilar(chosen.slice(0, slotIndex))) {
          stats.branchesCut.similar += 1;
          return true;
        }
        return false;
      }
    );
    return best && buildChosen(best.choices, best.rank);
  };

  /** The best menu at the first step that has one: as different as possible from the menus already offered. */
  const findNext = (offered: OfferedMenu[], lowestPointsOfBest: number): RankedCandidate | undefined => {
    countRepeated(offered);
    for (const step of differenceSteps) {
      const menu = findBest(
        offered,
        step,
        step.keepsToWindow ? lowestPointsOfBest - DIVERSITY_WINDOW_POINTS : undefined
      );
      if (menu) {
        return menu;
      }
    }
    return undefined;
  };

  // Search 1: the best menu, then the next ones, each compared with all that came before it.
  // When the group has already seen menus, the best one only says how good a menu can be.
  const seenBefore = problem.seenBefore ?? [];
  const best = findBest();
  const offers: RankedCandidate[] = best && seenBefore.length === 0 ? [best] : [];
  while (best && offers.length < MENUS_OFFERED) {
    const next = findNext([...seenBefore, ...offers], best.rank.lowestPoints);
    if (!next) {
      break;
    }
    offers.push(next);
  }
  offers.sort((a, b) => compareRanks(a.rank, b.rank));

  // Search 2, only when nothing fits the budget: the cheapest covering menu, for the no-solution report.
  // Here a branch is dropped when it cannot end up over the budget (search 1 has already been through
  // those menus) or cannot be cheaper than the cheapest menu found so far.
  let cheapestOver: Found | undefined;
  if (!best && Number.isFinite(budgetCents)) {
    explore(
      usefulChoices,
      0,
      () => {
        findCeiling(depth);
        if (
          !cheapestOver ||
          ceiling.costCents < cheapestOver.rank.costCents ||
          (ceiling.costCents === cheapestOver.rank.costCents && isBetterRank(ceiling, cheapestOver.rank))
        ) {
          cheapestOver = { rank: { ...ceiling }, choices: [...chosen] };
        }
      },
      (slotIndex) => {
        const { costCents } = totalsAt[slotIndex];
        if (
          costCents + dearestRest[slotIndex] <= budgetCents ||
          (cheapestOver !== undefined && costCents + cheapestRest[slotIndex] > cheapestOver.rank.costCents)
        ) {
          stats.branchesCut.budget += 1;
          return true;
        }
        if (!coversEveryone(slotIndex)) {
          stats.branchesCut.coverage += 1;
          return true;
        }
        return false;
      }
    );
  }

  return {
    offers,
    ...(best && offers.length === 0 ? { allSeen: true } : {}),
    ...(cheapestOver ? { closestOverBudget: buildChosen(cheapestOver.choices, cheapestOver.rank) } : {})
  };
}
