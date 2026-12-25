import type { Dish, Guest } from "@/lib/domain";
import { satisfactionScale } from "@/lib/menu-engine/guest-satisfaction";
import {
  DIVERSITY_WINDOW_POINTS,
  menuFamilyKey,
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
  /** Turns a complete choice into the plan the app shows. selection[i] is what slot i received. */
  buildCandidate: (
    selection: Dish[][],
    details: { key: string; servings: number[][]; estimatedCostCents: number; score: number; rank: MenuRank }
  ) => RankedCandidate;
};

export type MenuSearchResult = {
  /**
   * Menus that cover every guest and fit the budget, in the order the search
   * meets them. Only menus that the three-plan selection could still pick are
   * kept, so selecting from this list gives exactly the plans that selecting
   * from every possible menu would give.
   */
  candidates: RankedCandidate[];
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
};

/**
 * The few menus the three-plan selection can still pick: the three best with
 * different dishes, and the best menu of each of the three best families.
 * Everything else can be forgotten, and the weakest of these tells the search
 * what a new menu has to beat to matter at all.
 *
 * A menu that is equal to a kept one on every count never replaces it, because
 * the menu met first wins a complete tie.
 */
class Shortlist {
  private top: Array<{ candidate: RankedCandidate; arrival: number }> = [];
  private leaders: Array<{ family: string; candidate: RankedCandidate; arrival: number }> = [];
  private arrivals = 0;

  /**
   * Could a menu still be one of the plans shown, if it is at best this good?
   * Give a complete menu's own numbers, or for a partly built menu the best
   * each number could still become.
   */
  couldMatter(lowestPoints: number, totalPoints: number, tableAppeal: number, costCents: number): boolean {
    if (this.top.length < 3) {
      return true;
    }
    // As one of the three best menus overall.
    if (this.beats(lowestPoints, totalPoints, tableAppeal, costCents, this.top[2].candidate.rank)) {
      return true;
    }
    // Or as the best menu of one of the three best families, inside the diversity window of the best menu.
    if (lowestPoints < this.top[0].candidate.rank.lowestPoints - DIVERSITY_WINDOW_POINTS) {
      return false;
    }
    return (
      this.leaders.length < 3 ||
      this.beats(lowestPoints, totalPoints, tableAppeal, costCents, this.leaders[2].candidate.rank)
    );
  }

  private beats(lowestPoints: number, totalPoints: number, tableAppeal: number, costCents: number, kept: MenuRank): boolean {
    if (lowestPoints !== kept.lowestPoints) {
      return lowestPoints > kept.lowestPoints;
    }
    if (totalPoints !== kept.totalPoints) {
      return totalPoints > kept.totalPoints;
    }
    if (tableAppeal !== kept.tableAppeal) {
      return tableAppeal > kept.tableAppeal;
    }
    return costCents < kept.costCents;
  }

  offer(candidate: RankedCandidate): void {
    const arrival = this.arrivals;
    this.arrivals += 1;

    // The three best menus with different dishes. The same dishes always rank the same, so a repeat changes nothing.
    if (!this.top.some((entry) => entry.candidate.key === candidate.key)) {
      const position = this.top.findIndex((entry) => isBetterRank(candidate.rank, entry.candidate.rank));
      this.top.splice(position === -1 ? this.top.length : position, 0, { candidate, arrival });
      this.top.length = Math.min(this.top.length, 3);
    }

    // The best menu of each of the three best families.
    const family = menuFamilyKey(candidate);
    const current = this.leaders.findIndex((entry) => entry.family === family);
    if (current === -1 || isBetterRank(candidate.rank, this.leaders[current].candidate.rank)) {
      if (current !== -1) {
        this.leaders.splice(current, 1);
      }
      const position = this.leaders.findIndex((entry) => isBetterRank(candidate.rank, entry.candidate.rank));
      this.leaders.splice(position === -1 ? this.leaders.length : position, 0, { family, candidate, arrival });
      this.leaders.length = Math.min(this.leaders.length, 3);
    }
  }

  /** The kept menus in the order the search met them. */
  inArrivalOrder(): RankedCandidate[] {
    const kept = new Map<RankedCandidate, number>();
    for (const entry of [...this.top, ...this.leaders]) {
      kept.set(entry.candidate, entry.arrival);
    }
    return [...kept].sort((a, b) => a[1] - b[1]).map(([candidate]) => candidate);
  }
}

/**
 * Finds the menus worth choosing from, by branch and bound.
 *
 * A menu is ranked by four whole numbers, most important first: the course
 * points of the least satisfied guest, the points of all guests together, how
 * well the whole table suits the group, and the cost (see MenuRank).
 *
 * Menus are built slot by slot. Before going deeper, a partly built menu is
 * dropped when no way of finishing it could matter:
 *   - budget: even the cheapest remaining dishes would go over the budget;
 *   - coverage: the remaining slots cannot give some guest a safe dish they still need;
 *   - rank: even if every guest got their favourite dish in every remaining
 *     slot, the menu could not be one of the plans shown.
 * A dropped branch only holds menus that could not be in the answer, so the
 * result is the same as trying every combination.
 *
 * A menu must be strictly better than a kept one to replace it, so a branch that
 * can at best equal the kept menus is dropped as well. Equal menus are never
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
          covered: coverageGroups.map(() => new Uint32Array(wordCount))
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

  // One set of buffers per depth, so going deeper never allocates.
  const coveredAt: GuestBits[][] = Array.from({ length: depth + 1 }, () => coverageGroups.map(() => new Uint32Array(wordCount)));
  /** Each guest's course points from the slots filled so far. */
  const pointsAt: Int16Array[] = Array.from({ length: depth + 1 }, () => new Int16Array(guestCount));
  /** Shared courses: each guest's best rating so far. */
  const sharedAt: Uint8Array[][] = Array.from({ length: depth + 1 }, () =>
    sharedCourses.map(() => new Uint8Array(guestCount))
  );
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

  /**
   * The most the two satisfaction numbers could still become from here: every
   * guest gets their favourite dish in every remaining slot (for the least
   * satisfied guest), and every remaining slot gets its best single choice (for
   * all guests together). Neither is ever too low, so cutting on them is safe.
   * With no slots left they are the menu's own numbers.
   */
  let lowestCeiling = 0;
  let totalCeiling = 0;
  const findCeilings = (slotIndex: number, totalPoints: number): void => {
    const points = pointsAt[slotIndex];
    const rest = pointsRest[slotIndex];
    let lowest = Number.POSITIVE_INFINITY;
    let total = totalPoints + totalRest[slotIndex];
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
    lowestCeiling = guestCount === 0 ? 0 : lowest;
    totalCeiling = total;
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

  type VisitMenu = (totalPoints: number, tableAppeal: number, costCents: number) => void;
  type CutBranch = (slotIndex: number, totalPoints: number, tableAppeal: number, costCents: number) => boolean;

  /** Fills the slots from `slotIndex` on, in order, skipping every branch `cutBranch` rejects. */
  const explore = (
    slotIndex: number,
    totalPoints: number,
    tableAppeal: number,
    costCents: number,
    visitMenu: VisitMenu,
    cutBranch: CutBranch
  ): void => {
    if (slotIndex === depth) {
      stats.combinationsChecked += 1;
      visitMenu(totalPoints, tableAppeal, costCents);
      return;
    }
    const next = slotIndex + 1;
    const shared = sharedOfSlot[slotIndex];
    const points = pointsAt[slotIndex];
    const nextPoints = pointsAt[next];
    for (const choice of choicesBySlot[slotIndex]) {
      if (problem.skipDishesAlreadyChosen && choice.dishes.some((dish) => chosenIds.has(dish.id))) {
        continue;
      }
      for (let group = 0; group < groupCount; group += 1) {
        uniteInto(coveredAt[next][group], coveredAt[slotIndex][group], choice.covered[group]);
      }
      let nextTotal = totalPoints;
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
      const nextAppeal = tableAppeal + choice.appeal;
      const nextCost = costCents + choice.costCents;
      if (cutBranch(next, nextTotal, nextAppeal, nextCost)) {
        continue;
      }
      chosen[slotIndex] = choice;
      if (problem.skipDishesAlreadyChosen) {
        choice.dishes.forEach((dish) => chosenIds.add(dish.id));
      }
      explore(next, nextTotal, nextAppeal, nextCost, visitMenu, cutBranch);
      if (problem.skipDishesAlreadyChosen) {
        choice.dishes.forEach((dish) => chosenIds.delete(dish.id));
      }
    }
  };

  // Search 1: the menus that cover everyone and fit the budget.
  const shortlist = new Shortlist();
  explore(
    0,
    0,
    0,
    0,
    (totalPoints, tableAppeal, costCents) => {
      findCeilings(depth, totalPoints);
      if (!shortlist.couldMatter(lowestCeiling, totalPoints, tableAppeal, costCents)) {
        return;
      }
      shortlist.offer(buildChosen(chosen, { lowestPoints: lowestCeiling, totalPoints, tableAppeal, costCents }));
    },
    (slotIndex, totalPoints, tableAppeal, costCents) => {
      if (costCents + cheapestRest[slotIndex] > budgetCents) {
        stats.branchesCut.budget += 1;
        return true;
      }
      if (!coversEveryone(slotIndex)) {
        stats.branchesCut.coverage += 1;
        return true;
      }
      if (slotIndex < depth) {
        findCeilings(slotIndex, totalPoints);
        if (
          !shortlist.couldMatter(
            lowestCeiling,
            totalCeiling,
            tableAppeal + appealRest[slotIndex],
            costCents + cheapestRest[slotIndex]
          )
        ) {
          stats.branchesCut.score += 1;
          return true;
        }
      }
      return false;
    }
  );
  const candidates = shortlist.inArrivalOrder();

  // Search 2, only when nothing fits the budget: the cheapest covering menu, for the no-solution report.
  // Here a branch is dropped when it cannot end up over the budget (search 1 has already been through
  // those menus) or cannot be cheaper than the cheapest menu found so far.
  let cheapestOver: { rank: MenuRank; choices: Choice[] } | undefined;
  if (candidates.length === 0 && Number.isFinite(budgetCents)) {
    explore(
      0,
      0,
      0,
      0,
      (totalPoints, tableAppeal, costCents) => {
        findCeilings(depth, totalPoints);
        const rank: MenuRank = { lowestPoints: lowestCeiling, totalPoints, tableAppeal, costCents };
        if (
          !cheapestOver ||
          costCents < cheapestOver.rank.costCents ||
          (costCents === cheapestOver.rank.costCents && isBetterRank(rank, cheapestOver.rank))
        ) {
          cheapestOver = { rank, choices: [...chosen] };
        }
      },
      (slotIndex, _totalPoints, _tableAppeal, costCents) => {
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
    candidates,
    ...(cheapestOver ? { closestOverBudget: buildChosen(cheapestOver.choices, cheapestOver.rank) } : {})
  };
}
