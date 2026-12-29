/**
 * The plain way to choose the menus to offer, from a list of every allowed menu.
 *
 * The app looks for the next menu step by step and never sees most menus. This
 * version goes through the whole list, works out for every menu how alike it is
 * to the ones already offered and how many dishes it repeats, and takes the least
 * alike one, or the best-ranked of them when several are equally unlike. It is
 * written on its own and uses nothing from the app's version of the rule, so the
 * two can check each other.
 */
import type { Dish } from "@/lib/domain";
import { compareRanks, type RankedCandidate } from "@/lib/menu-engine/plan-ranking";

const MOST_POINTS_LOST = 2;

const idsOf = (menu: RankedCandidate, counts: (dish: Dish) => boolean): string[] =>
  menu.dishes
    .map(({ dish }) => dish)
    .filter(counts)
    .map((dish) => dish.id)
    .sort();

/** What decides how alike two menus are: the mains, and everything but the drink and the sauces. */
type Looks = { mains: string[]; meal: string[] };

const looksOf = (menu: RankedCandidate): Looks => ({
  mains: idsOf(menu, (dish) => dish.category === "MAIN"),
  meal: idsOf(menu, (dish) => !["DRINK", "SAUCE"].includes(dish.category) && dish.hotpotRole !== "SAUCE")
});

/** 0 is a completely different meal, 4 is the same meal with another drink or sauce. */
function likeness(menu: Looks, offered: Looks[]): number {
  const mainsSeen = offered.flatMap((other) => other.mains);
  const newMains = menu.mains.filter((main) => !mainsSeen.includes(main)).length;
  if (newMains > 0) {
    return newMains === menu.mains.length ? 0 : 1;
  }
  if (!offered.some((other) => other.mains.join() === menu.mains.join())) {
    return 2;
  }
  return offered.some((other) => other.meal.join() === menu.meal.join()) ? 4 : 3;
}

/** `allowed` holds every menu that covers everyone and fits the budget, in the order they were met. */
export function chooseOffers(allowed: RankedCandidate[]): RankedCandidate[] {
  const looks = new Map(allowed.map((menu) => [menu.key, looksOf(menu)]));
  const offers: RankedCandidate[] = [];
  while (offers.length < 3) {
    const served = new Set(offers.flatMap((other) => other.dishes.map(({ dish }) => dish.id)));
    let next: { menu: RankedCandidate; likeness: number } | undefined;
    for (const candidate of allowed) {
      if (offers.some((other) => other.key === candidate.key)) {
        continue;
      }
      const repeatedDishes = candidate.dishes.filter(({ dish }) => served.has(dish.id)).length;
      const menu = { ...candidate, rank: { ...candidate.rank, repeatedDishes } };
      let alike = offers.length === 0 ? 0 : likeness(looks.get(menu.key)!, offers.map((other) => looks.get(other.key)!));
      if (offers.length > 0 && menu.rank.lowestPoints < offers[0].rank.lowestPoints - MOST_POINTS_LOST) {
        // Too much worse for one guest: only taken when nothing else is left.
        alike = 4;
      }
      if (!next || alike < next.likeness || (alike === next.likeness && compareRanks(menu.rank, next.menu.rank) < 0)) {
        next = { menu, likeness: alike };
      }
    }
    if (!next) {
      break;
    }
    offers.push(next.menu);
  }
  return offers.sort((a, b) => compareRanks(a.rank, b.rank));
}
