/**
 * The plain way to choose the menus to offer, from a list of every allowed menu.
 *
 * The app looks for the next menu step by step and never sees most menus. This
 * version goes through the whole list, works out for every menu how alike it is
 * to the ones already offered and how often it repeats a dish, and takes the least
 * alike one, or the best-ranked of them when several are equally unlike. It is
 * written on its own and uses nothing from the app's version of the rule, so the
 * two can check each other.
 */
import type { Dish } from "@/lib/domain";
import { compareRanks, type RankedCandidate } from "@/lib/menu-engine/plan-ranking";

const MOST_POINTS_LOST = 2;

type Menu = Pick<RankedCandidate, "dishes">;

const idsOf = (menu: Menu, counts: (dish: Dish) => boolean): string[] =>
  menu.dishes
    .map(({ dish }) => dish)
    .filter(counts)
    .map((dish) => dish.id)
    .sort();

/** What decides how alike two menus are: the mains, and everything but the drink and the sauces. */
type Looks = { mains: string[]; meal: string[] };

const looksOf = (menu: Menu): Looks => ({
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

/**
 * `allowed` holds every menu that covers everyone and fits the budget, in the
 * order they were met. `seenBefore` holds the menus the group already knows.
 */
export function chooseOffers(allowed: RankedCandidate[], seenBefore: Menu[] = []): RankedCandidate[] {
  const looks = new Map(allowed.map((menu) => [menu.key, looksOf(menu)]));
  const mostPoints = Math.max(...allowed.map((menu) => menu.rank.lowestPoints));
  const offers: RankedCandidate[] = [];
  while (offers.length < 3) {
    const known = [...seenBefore, ...offers];
    const knownKeys = new Set(known.map((other) => idsOf(other, () => true).join("|")));
    const knownLooks = known.map(looksOf);
    const served = known.flatMap((other) => other.dishes.map(({ dish }) => dish.id));
    let next: { menu: RankedCandidate; likeness: number } | undefined;
    for (const candidate of allowed) {
      if (knownKeys.has(candidate.key)) {
        continue;
      }
      const repeatedDishes = candidate.dishes.flatMap(({ dish }) => served.filter((id) => id === dish.id)).length;
      const menu = { ...candidate, rank: { ...candidate.rank, repeatedDishes } };
      let alike = known.length === 0 ? 0 : likeness(looks.get(menu.key)!, knownLooks);
      if (known.length > 0 && menu.rank.lowestPoints < mostPoints - MOST_POINTS_LOST) {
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
