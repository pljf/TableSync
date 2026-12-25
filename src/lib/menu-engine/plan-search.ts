import type { Dish, Guest } from "@/lib/domain";
import { DIVERSITY_SCORE_WINDOW, candidateFamilyKey, outranks, type Candidate } from "@/lib/menu-engine/plan-ranking";
import type { MenuSearchStats } from "@/lib/menu-engine/search-stats";

/** One part of a menu, filled from its own pool: "1 or 2 mains", "2 sides", "a drink". */
export type MenuSlot = {
  /** The dishes allowed here, in the order they are tried. */
  pool: Dish[];
  /** The fewest and the most dishes taken from the pool. */
  min: number;
  max: number;
  /** Servings for each dish of one choice, in the same order as the choice. */
  servings: (choice: Dish[]) => number[];
  /** Points added to the plan score when the slot gets at least one dish (Dinner's dessert bonus). */
  scoreBonusWhenFilled?: number;
  /** A structure rule on this slot's choice, such as "a BBQ needs one plant-based main". */
  accepts?: (choice: Dish[]) => boolean;
};

export type MenuSearchProblem = {
  /** The slots in the order they are filled. Menus are tried in this order, first slot outermost. */
  slots: MenuSlot[];
  guests: Guest[];
  /** The group's score for one dish. */
  dishScore: (dish: Dish) => number;
  /** Ids of the guests who can safely eat a dish. */
  safeGuestIds: (dish: Dish) => Iterable<string>;
  /** Ids of the guests who like something in a dish. */
  likedGuestIds: (dish: Dish) => Iterable<string>;
  /** Every guest needs at least one safe dish from each group, for example a main and a side. */
  coverageGroups: Array<(dish: Dish) => boolean>;
  /** Added to the average dish score: 12 for Dinner, 16 for the slot formats, 18 for Hotpot. */
  scoreConstant: number;
  /** Infinity when the room has no budget. */
  budgetCents: number;
  /** True when a dish can sit in two pools and must not be served twice in one menu. */
  skipDishesAlreadyChosen?: boolean;
  /** Turns a complete choice into the plan the app shows. selection[i] is what slot i received. */
  buildCandidate: (
    selection: Dish[][],
    details: { key: string; servings: number[][]; estimatedCostCents: number; score: number }
  ) => Candidate;
};

export type MenuSearchResult = {
  /**
   * Menus that cover every guest and fit the budget, in the order the search
   * meets them. Only menus that the three-plan selection could still pick are
   * kept, so selecting from this list gives exactly the plans that selecting
   * from every possible menu would give.
   */
  candidates: Candidate[];
  /** The cheapest covering menu when none fits the budget (ties: higher score, then met first). */
  closestOverBudget?: Candidate;
};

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

/** A set of guests, one bit per guest, so "who is covered" and "who likes this" take a few machine operations. */
type GuestBits = Uint32Array;

function countBits(bits: GuestBits): number {
  let total = 0;
  for (let index = 0; index < bits.length; index += 1) {
    let word = bits[index];
    word -= (word >>> 1) & 0x55555555;
    word = (word & 0x33333333) + ((word >>> 2) & 0x33333333);
    total += Math.imul((word + (word >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
  }
  return total;
}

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
  scoreSum: number;
  bonus: number;
  /** Guests who like at least one of these dishes. */
  liked: GuestBits;
  /** For each coverage group, the guests these dishes cover. */
  covered: GuestBits[];
};

/** The best the remaining slots can still add, for one way of deciding how many dishes each of them takes. */
type RemainingProfile = {
  size: number;
  scoreSum: number;
  bonus: number;
  /** The most guests the remaining dishes could add to the "likes something" count. */
  likedGain: number;
};

/**
 * The few menus the three-plan selection can still pick: the three best with
 * different dishes, and the best menu of each of the three best families.
 * Everything else can be forgotten, and the weakest of these tells the search
 * what a new menu has to beat to matter at all.
 */
class Shortlist {
  private top: Array<{ candidate: Candidate; arrival: number }> = [];
  private leaders: Array<{ family: string; candidate: Candidate; arrival: number }> = [];
  private arrivals = 0;
  /** A menu scoring below this cannot be picked, whatever its dishes. */
  scoreToBeat = Number.NEGATIVE_INFINITY;
  /** Once three families are known: the best menu of the third-best family. A menu must outrank it to be kept. */
  weakestLeader: Candidate | undefined;

  offer(candidate: Candidate): void {
    const arrival = this.arrivals;
    this.arrivals += 1;

    // The three best menus with different dishes. A repeat of a kept menu never replaces it.
    if (!this.top.some((entry) => entry.candidate.key === candidate.key)) {
      const position = this.top.findIndex((entry) => outranks(candidate, entry.candidate));
      this.top.splice(position === -1 ? this.top.length : position, 0, { candidate, arrival });
      this.top.length = Math.min(this.top.length, 3);
    }

    // The best menu of each of the three best families.
    const family = candidateFamilyKey(candidate);
    const current = this.leaders.findIndex((entry) => entry.family === family);
    if (current === -1 || outranks(candidate, this.leaders[current].candidate)) {
      if (current !== -1) {
        this.leaders.splice(current, 1);
      }
      const position = this.leaders.findIndex((entry) => outranks(candidate, entry.candidate));
      this.leaders.splice(position === -1 ? this.leaders.length : position, 0, { family, candidate, arrival });
      this.leaders.length = Math.min(this.leaders.length, 3);
    }
    this.weakestLeader = this.leaders.length === 3 ? this.leaders[2].candidate : undefined;

    // A menu matters only if it can be one of the three best, or lead one of the
    // three best families while staying inside the diversity window of the best.
    if (this.top.length === 3) {
      const thirdFamily = this.weakestLeader?.score ?? Number.NEGATIVE_INFINITY;
      this.scoreToBeat = Math.min(
        this.top[2].candidate.score,
        Math.max(thirdFamily, this.top[0].candidate.score - DIVERSITY_SCORE_WINDOW)
      );
    }
  }

  /** The kept menus in the order the search met them. */
  inArrivalOrder(): Candidate[] {
    const kept = new Map<Candidate, number>();
    for (const entry of [...this.top, ...this.leaders]) {
      kept.set(entry.candidate, entry.arrival);
    }
    return [...kept].sort((a, b) => a[1] - b[1]).map(([candidate]) => candidate);
  }
}

/**
 * Finds the menus worth choosing from, by branch and bound.
 *
 * Menus are built slot by slot in a fixed order. Before going deeper, a partly
 * built menu is dropped when no way of finishing it could matter:
 *   - budget: even the cheapest remaining dishes would go over the budget;
 *   - coverage: the remaining slots cannot give some guest a safe dish they still need;
 *   - score: its best possible score is below what the three-plan selection could still pick.
 * A dropped branch only holds menus that could not be in the answer, so the
 * result is the same as trying every combination.
 *
 * Menus that tie on score are ranked by their key, and nothing can be said
 * about a key before the menu is complete. Ties are therefore still visited one
 * by one, but they are only compared, not built.
 */
export function searchMenus(problem: MenuSearchProblem, stats: MenuSearchStats): MenuSearchResult {
  const { slots, guests, coverageGroups, scoreConstant, budgetCents } = problem;
  const depth = slots.length;
  const groupCount = coverageGroups.length;
  const wordCount = Math.max(1, Math.ceil(guests.length / 32));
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

  // Work out each dish once.
  const dishFacts = new Map<Dish, { score: number; liked: GuestBits; safe: GuestBits; groups: boolean[] }>();
  const factsOf = (dish: Dish) => {
    let facts = dishFacts.get(dish);
    if (!facts) {
      facts = {
        score: problem.dishScore(dish),
        liked: bitsOf(problem.likedGuestIds(dish)),
        safe: bitsOf(problem.safeGuestIds(dish)),
        groups: coverageGroups.map((belongs) => belongs(dish))
      };
      dishFacts.set(dish, facts);
    }
    return facts;
  };

  // Work out each way of filling each slot once: smaller choices first, then in pool order.
  // A choice that breaks the slot's own structure rule is never tried at all.
  const choicesBySlot: Choice[][] = slots.map((slot) => {
    const choices: Choice[] = [];
    for (let size = slot.min; size <= slot.max; size += 1) {
      for (const dishes of combinations(slot.pool, size)) {
        if (slot.accepts && !slot.accepts(dishes)) {
          continue;
        }
        const servings = slot.servings(dishes);
        const choice: Choice = {
          dishes,
          servings,
          costCents: 0,
          scoreSum: 0,
          bonus: dishes.length > 0 ? (slot.scoreBonusWhenFilled ?? 0) : 0,
          liked: new Uint32Array(wordCount),
          covered: coverageGroups.map(() => new Uint32Array(wordCount))
        };
        dishes.forEach((dish, index) => {
          const facts = factsOf(dish);
          choice.costCents += scaledCost(dish, servings[index]);
          choice.scoreSum += facts.score;
          addInto(choice.liked, facts.liked);
          for (let group = 0; group < groupCount; group += 1) {
            if (facts.groups[group]) {
              addInto(choice.covered[group], facts.safe);
            }
          }
        });
        choices.push(choice);
      }
    }
    return choices;
  });

  // What the slots from position i onward can add: at the very least and at the very
  // most in cost, and at the very most in covered guests, liked guests and score.
  const cheapestRest: number[] = new Array(depth + 1).fill(0);
  const dearestRest: number[] = new Array(depth + 1).fill(0);
  const coverableLater: GuestBits[][] = Array.from({ length: depth + 1 }, () => coverageGroups.map(() => new Uint32Array(wordCount)));
  const likeableLater: GuestBits[] = Array.from({ length: depth + 1 }, () => new Uint32Array(wordCount));
  const profilesFrom: RemainingProfile[][] = Array.from({ length: depth + 1 }, () => []);
  profilesFrom[depth].push({ size: 0, scoreSum: 0, bonus: 0, likedGain: 0 });
  for (let index = depth - 1; index >= 0; index -= 1) {
    let cheapest = Number.POSITIVE_INFINITY;
    let dearest = Number.NEGATIVE_INFINITY;
    likeableLater[index].set(likeableLater[index + 1]);
    for (let group = 0; group < groupCount; group += 1) {
      coverableLater[index][group].set(coverableLater[index + 1][group]);
    }
    const bestBySize = new Map<number, RemainingProfile>();
    for (const choice of choicesBySlot[index]) {
      cheapest = Math.min(cheapest, choice.costCents);
      dearest = Math.max(dearest, choice.costCents);
      addInto(likeableLater[index], choice.liked);
      for (let group = 0; group < groupCount; group += 1) {
        addInto(coverableLater[index][group], choice.covered[group]);
      }
      const size = choice.dishes.length;
      const best = bestBySize.get(size) ?? { size, scoreSum: Number.NEGATIVE_INFINITY, bonus: 0, likedGain: 0 };
      best.scoreSum = Math.max(best.scoreSum, choice.scoreSum);
      best.bonus = Math.max(best.bonus, choice.bonus);
      best.likedGain = Math.max(best.likedGain, countBits(choice.liked));
      bestBySize.set(size, best);
    }
    cheapestRest[index] = cheapestRest[index + 1] + cheapest;
    dearestRest[index] = dearestRest[index + 1] + dearest;
    for (const here of bestBySize.values()) {
      for (const later of profilesFrom[index + 1]) {
        profilesFrom[index].push({
          size: here.size + later.size,
          scoreSum: here.scoreSum + later.scoreSum,
          bonus: here.bonus + later.bonus,
          likedGain: here.likedGain + later.likedGain
        });
      }
    }
  }

  // One set of buffers per depth, so going deeper never allocates.
  const likedAt: GuestBits[] = Array.from({ length: depth + 1 }, () => new Uint32Array(wordCount));
  const coveredAt: GuestBits[][] = Array.from({ length: depth + 1 }, () => coverageGroups.map(() => new Uint32Array(wordCount)));
  const scratch = new Uint32Array(wordCount);
  const chosen: Choice[] = new Array(depth);
  const chosenIds = new Set<string>();

  // The same expression, in the same order, as the plan score has always used.
  const scoreOf = (size: number, scoreSum: number, bonus: number, likedCount: number) =>
    Math.round(scoreSum / size + scoreConstant + bonus + likedCount * 4);

  const coversEveryone = (slotIndex: number): boolean => {
    for (let group = 0; group < groupCount; group += 1) {
      if (!togetherAreEveryone(coveredAt[slotIndex][group], coverableLater[slotIndex][group], everyone)) {
        return false;
      }
    }
    return true;
  };

  /**
   * The highest score any way of finishing the menu could reach: the best
   * dishes left for the average, and the most guests that could still be added
   * to "likes something". It is never too low, so cutting on it is safe.
   */
  const bestScoreStillReachable = (slotIndex: number, size: number, scoreSum: number, bonus: number): number => {
    const likedNow = countBits(likedAt[slotIndex]);
    uniteInto(scratch, likedAt[slotIndex], likeableLater[slotIndex]);
    const likedCeiling = countBits(scratch);
    let best = Number.NEGATIVE_INFINITY;
    for (const profile of profilesFrom[slotIndex]) {
      const liked = Math.min(likedCeiling, likedNow + profile.likedGain);
      const reachable = scoreOf(size + profile.size, scoreSum + profile.scoreSum, bonus + profile.bonus, liked);
      if (reachable > best) {
        best = reachable;
      }
    }
    return best;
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

  const buildChosen = (choices: Choice[], key: string, estimatedCostCents: number, score: number): Candidate =>
    problem.buildCandidate(
      choices.map((choice) => choice.dishes),
      { key, servings: choices.map((choice) => choice.servings), estimatedCostCents, score }
    );

  type VisitMenu = (size: number, scoreSum: number, bonus: number, costCents: number) => void;
  type CutBranch = (slotIndex: number, size: number, scoreSum: number, bonus: number, costCents: number) => boolean;

  /** Fills the slots from `slotIndex` on, in order, skipping every branch `cutBranch` rejects. */
  const explore = (
    slotIndex: number,
    size: number,
    scoreSum: number,
    bonus: number,
    costCents: number,
    visitMenu: VisitMenu,
    cutBranch: CutBranch
  ): void => {
    if (slotIndex === depth) {
      stats.combinationsChecked += 1;
      visitMenu(size, scoreSum, bonus, costCents);
      return;
    }
    const next = slotIndex + 1;
    for (const choice of choicesBySlot[slotIndex]) {
      if (problem.skipDishesAlreadyChosen && choice.dishes.some((dish) => chosenIds.has(dish.id))) {
        continue;
      }
      uniteInto(likedAt[next], likedAt[slotIndex], choice.liked);
      for (let group = 0; group < groupCount; group += 1) {
        uniteInto(coveredAt[next][group], coveredAt[slotIndex][group], choice.covered[group]);
      }
      const nextSize = size + choice.dishes.length;
      const nextScoreSum = scoreSum + choice.scoreSum;
      const nextBonus = bonus + choice.bonus;
      const nextCost = costCents + choice.costCents;
      if (cutBranch(next, nextSize, nextScoreSum, nextBonus, nextCost)) {
        continue;
      }
      chosen[slotIndex] = choice;
      if (problem.skipDishesAlreadyChosen) {
        choice.dishes.forEach((dish) => chosenIds.add(dish.id));
      }
      explore(next, nextSize, nextScoreSum, nextBonus, nextCost, visitMenu, cutBranch);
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
    0,
    (size, scoreSum, bonus, costCents) => {
      const score = scoreOf(size, scoreSum, bonus, countBits(likedAt[depth]));
      if (score < shortlist.scoreToBeat) {
        return;
      }
      // Most menus that get this far tie on score with one already kept. A tie is
      // settled by the key alone, so compare keys before building the whole plan.
      const key = keyOf(chosen);
      const weakest = shortlist.weakestLeader;
      if (weakest && score === weakest.score && key.localeCompare(weakest.key) >= 0) {
        return;
      }
      shortlist.offer(buildChosen(chosen, key, costCents, score));
    },
    (slotIndex, size, scoreSum, bonus, costCents) => {
      if (costCents + cheapestRest[slotIndex] > budgetCents) {
        stats.branchesCut.budget += 1;
        return true;
      }
      if (!coversEveryone(slotIndex)) {
        stats.branchesCut.coverage += 1;
        return true;
      }
      if (slotIndex < depth && bestScoreStillReachable(slotIndex, size, scoreSum, bonus) < shortlist.scoreToBeat) {
        stats.branchesCut.score += 1;
        return true;
      }
      return false;
    }
  );
  const candidates = shortlist.inArrivalOrder();

  // Search 2, only when nothing fits the budget: the cheapest covering menu, for the no-solution report.
  // Here a branch is dropped when it cannot end up over the budget (search 1 has already been through
  // those menus) or cannot be cheaper than the cheapest menu found so far.
  let cheapestOver: { costCents: number; score: number; choices: Choice[] } | undefined;
  if (candidates.length === 0 && Number.isFinite(budgetCents)) {
    explore(
      0,
      0,
      0,
      0,
      0,
      (size, scoreSum, bonus, costCents) => {
        const score = scoreOf(size, scoreSum, bonus, countBits(likedAt[depth]));
        if (!cheapestOver || costCents < cheapestOver.costCents || (costCents === cheapestOver.costCents && score > cheapestOver.score)) {
          cheapestOver = { costCents, score, choices: [...chosen] };
        }
      },
      (slotIndex, _size, _scoreSum, _bonus, costCents) => {
        if (
          costCents + dearestRest[slotIndex] <= budgetCents ||
          (cheapestOver !== undefined && costCents + cheapestRest[slotIndex] > cheapestOver.costCents)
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
    ...(cheapestOver
      ? { closestOverBudget: buildChosen(cheapestOver.choices, keyOf(cheapestOver.choices), cheapestOver.costCents, cheapestOver.score) }
      : {})
  };
}
