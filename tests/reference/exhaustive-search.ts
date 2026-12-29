/**
 * The plain way to solve the problem that `searchMenus` solves by branch and bound:
 * build every menu, throw away the ones that break a rule, rank the rest.
 *
 * Nothing is skipped early and nothing is worked out step by step: every menu is
 * checked and ranked from scratch. It is slow on purpose. Tests and the measuring
 * script run both searches on the same rooms and require the same plans.
 */
import type { Dish } from "@/lib/domain";
import { satisfactionScale } from "@/lib/menu-engine/guest-satisfaction";
import { combinations, inSearchOrder, scaledCost, type MenuSearch } from "@/lib/menu-engine/menu-search";
import { isBetterRank, scoreOfRank, type MenuRank, type RankedCandidate } from "@/lib/menu-engine/plan-ranking";
import { chooseOffers } from "./choose-offers";

export const searchMenusExhaustively: MenuSearch = (problem, stats) => {
  const { slots, guests, coverageGroups, budgetCents } = problem;
  const courseNames = [...new Set(slots.map((slot) => slot.course))];

  // Every way to fill each slot, in the order the real search tries them, so that
  // "the menu met first wins a complete tie" means the same thing in both.
  const choicesBySlot = slots.map((slot) => {
    const pool = inSearchOrder(slot.pool, problem.dishPoints);
    const choices: Dish[][] = [];
    for (let size = slot.min; size <= slot.max; size += 1) {
      choices.push(...combinations(pool, size));
    }
    return choices;
  });

  const rankOf = (selection: Dish[][], costCents: number): MenuRank => {
    const dishes = selection.flat();
    const pointsByGuest = guests.map(() => 0);
    for (const course of courseNames) {
      const served = selection.filter((_, index) => slots[index].course === course).flat();
      guests.forEach((_, guest) => {
        pointsByGuest[guest] += Math.max(0, ...served.map((dish) => problem.dishPoints(dish)[guest]));
      });
    }
    let tableAppeal = 0;
    for (const dish of dishes) {
      const points = problem.dishPoints(dish);
      guests.forEach((_, guest) => {
        tableAppeal += points[guest] - satisfactionScale.canEat;
      });
    }
    return {
      lowestPoints: guests.length === 0 ? 0 : Math.min(...pointsByGuest),
      totalPoints: pointsByGuest.reduce((sum, points) => sum + points, 0),
      tableAppeal,
      // Counted by chooseOffers, once it is known what was offered before.
      repeatedDishes: 0,
      costCents
    };
  };

  const coversEveryone = (dishes: Dish[]): boolean =>
    coverageGroups.every((belongs) => {
      const covered = new Set<string>();
      for (const dish of dishes) {
        if (belongs(dish)) {
          for (const guestId of problem.safeGuestIds(dish)) {
            covered.add(guestId);
          }
        }
      }
      return guests.every((guest) => covered.has(guest.id));
    });

  const build = (selection: Dish[][], servings: number[][], rank: MenuRank): RankedCandidate =>
    problem.buildCandidate(selection, {
      key: selection.flat().map((dish) => dish.id).sort().join("|"),
      servings,
      estimatedCostCents: rank.costCents,
      score: scoreOfRank(rank, guests.length, courseNames.length),
      rank
    });

  /** Every menu that covers everyone and fits the budget. */
  const allowed: RankedCandidate[] = [];
  let cheapestOver: { selection: Dish[][]; servings: number[][]; rank: MenuRank } | undefined;

  const check = (selection: Dish[][]): void => {
    stats.combinationsChecked += 1;
    if (slots.some((slot, index) => slot.accepts && !slot.accepts(selection[index]))) {
      return;
    }
    if (!coversEveryone(selection.flat())) {
      return;
    }
    const servings = selection.map((choice, index) => slots[index].servings(choice));
    let costCents = 0;
    selection.forEach((choice, slotIndex) => {
      choice.forEach((dish, dishIndex) => {
        costCents += scaledCost(dish, servings[slotIndex][dishIndex]);
      });
    });
    const rank = rankOf(selection, costCents);
    if (costCents <= budgetCents) {
      allowed.push(build(selection, servings, rank));
      return;
    }
    if (
      !cheapestOver ||
      costCents < cheapestOver.rank.costCents ||
      (costCents === cheapestOver.rank.costCents && isBetterRank(rank, cheapestOver.rank))
    ) {
      cheapestOver = { selection, servings, rank };
    }
  };

  const fill = (slotIndex: number, selection: Dish[][]): void => {
    if (slotIndex === slots.length) {
      check(selection);
      return;
    }
    for (const choice of choicesBySlot[slotIndex]) {
      if (
        problem.skipDishesAlreadyChosen &&
        choice.some((dish) => selection.some((earlier) => earlier.some((other) => other.id === dish.id)))
      ) {
        continue;
      }
      fill(slotIndex + 1, [...selection, choice]);
    }
  };
  fill(0, []);

  const offers = chooseOffers(allowed, problem.seenBefore);
  return {
    offers,
    ...(allowed.length > 0 && offers.length === 0 ? { allSeen: true } : {}),
    ...(allowed.length === 0 && cheapestOver
      ? { closestOverBudget: build(cheapestOver.selection, cheapestOver.servings, cheapestOver.rank) }
      : {})
  };
};
