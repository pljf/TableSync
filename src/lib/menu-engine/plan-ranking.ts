import type { GeneratedPlan } from "@/lib/domain";
import { satisfactionScale } from "@/lib/menu-engine/guest-satisfaction";

/**
 * What makes one menu better than another, most important first. All of them are
 * whole numbers, so two menus compare the same way on every machine.
 */
export type MenuRank = {
  /** The course points of the least satisfied guest. Higher is better. */
  lowestPoints: number;
  /** Every guest's course points added up. For one group of guests this orders menus like the average. Higher is better. */
  totalPoints: number;
  /**
   * How well the whole table suits the group, counted over every dish and every
   * guest with "fine" as zero: +2 for a like, -2 for a dislike, -4 for a dish
   * the guest cannot eat, -1 for a spice change. Higher is better.
   */
  tableAppeal: number;
  /**
   * How often its dishes were offered before this menu: a dish counts once for
   * every earlier menu that has it. It is 0 for the first menu. Lower is better,
   * so the options bring different drinks and sides whenever the group likes them
   * equally.
   */
  repeatedDishes: number;
  /** The estimated cost. Lower is better. */
  costCents: number;
};

/** A complete menu the search found, with its rank and the key that identifies its set of dishes. */
export type RankedCandidate = GeneratedPlan & {
  key: string;
  rank: MenuRank;
};

/** Negative when `a` is the better menu, positive when `b` is, 0 when they are equal on every count. */
export function compareRanks(a: MenuRank, b: MenuRank): number {
  return (
    b.lowestPoints - a.lowestPoints ||
    b.totalPoints - a.totalPoints ||
    b.tableAppeal - a.tableAppeal ||
    a.repeatedDishes - b.repeatedDishes ||
    a.costCents - b.costCents
  );
}

export function isBetterRank(a: MenuRank, b: MenuRank): boolean {
  return compareRanks(a, b) < 0;
}

/**
 * The number stored with a plan. The app shows plans by this number, highest
 * first, so it is built to sort the way the ranking does: the least satisfied
 * guest's satisfaction in tenths of a percent, times 1,000, plus the average
 * guest's satisfaction in tenths of a percent. 658730 reads as "least satisfied
 * guest 65.8%, average guest 73.0%". Table appeal, repeated dishes and cost are
 * not in it.
 */
export function scoreOfRank(rank: MenuRank, guestCount: number, courseCount: number): number {
  const bestPerGuest = courseCount * satisfactionScale.best;
  if (guestCount === 0 || bestPerGuest === 0) {
    // Nobody to disappoint.
    return 1000 * 1000 + 1000;
  }
  const lowestTenths = Math.round((1000 * rank.lowestPoints) / bestPerGuest);
  const averageTenths = Math.round((1000 * rank.totalPoints) / (bestPerGuest * guestCount));
  return lowestTenths * 1000 + averageTenths;
}
