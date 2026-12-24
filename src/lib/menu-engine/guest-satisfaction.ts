import type { Dish, Guest } from "@/lib/domain";
import { dishMatchesTerms, evaluateDishForGuest } from "@/lib/menu-engine/constraints";

/**
 * How one guest rates one dish, in points.
 *
 * This is a model of satisfaction, not a measurement of real people. It is a
 * four-step ladder with equal steps (cannot eat < dislikes < fine < likes) and
 * a half step down when the spicy part has to be served separately.
 * Price and preparation time are deliberately not part of it.
 */
export const satisfactionScale = {
  /** The dish is unsafe for this guest: allergy, diet, or spice that cannot be left out. */
  cannotEat: 0,
  /** The guest can eat the dish and has said nothing for or against it. */
  canEat: 4,
  /** Added when the dish matches something the guest likes. */
  likedBonus: 2,
  /** Taken away when the dish matches something the guest dislikes. */
  dislikedPenalty: 2,
  /** Taken away when the spicy part must be served separately for this guest. */
  spiceAdjustmentPenalty: 1,
  /** The best possible rating: a dish the guest can eat and likes. */
  best: 6
} as const;

export type GuestSatisfaction = {
  guestId: string;
  guestName: string;
  /** Points this guest gives the plan's dishes, added up. */
  points: number;
  /** The points the same number of dishes would get if the guest liked every one. */
  bestPossiblePoints: number;
  /** points / bestPossiblePoints as a percentage, from 0 to 100. */
  satisfaction: number;
};

export type PlanSatisfaction = {
  guests: GuestSatisfaction[];
  /** The least satisfied guest. An average can hide this person; this number cannot. */
  lowest: number;
  /** The mean over all guests. */
  average: number;
};

/** Points from 0 to 6 that one guest gives one dish. */
export function dishPointsForGuest(dish: Dish, guest: Guest): number {
  const safety = evaluateDishForGuest(dish, guest);
  if (!safety.safe) {
    // Liking an ingredient does not help if the guest cannot eat the dish.
    return satisfactionScale.cannotEat;
  }

  const liked = dishMatchesTerms(dish, guest.preference.likes).length > 0;
  const disliked = dishMatchesTerms(dish, guest.preference.dislikes).length > 0;
  return (
    satisfactionScale.canEat +
    (liked ? satisfactionScale.likedBonus : 0) -
    (disliked ? satisfactionScale.dislikedPenalty : 0) -
    (safety.requiresSpiceAdjustment ? satisfactionScale.spiceAdjustmentPenalty : 0)
  );
}

/** Whole-number points as a percentage of the best possible, so the result never depends on the order of a sum. */
function asPercentage(points: number, bestPossiblePoints: number): number {
  return bestPossiblePoints === 0 ? 0 : (points * 100) / bestPossiblePoints;
}

/** One guest's satisfaction with a set of dishes: their points as a share of the best possible. */
export function guestSatisfaction(dishes: Dish[], guest: Guest): GuestSatisfaction {
  const points = dishes.reduce((sum, dish) => sum + dishPointsForGuest(dish, guest), 0);
  const bestPossiblePoints = dishes.length * satisfactionScale.best;
  return {
    guestId: guest.id,
    guestName: guest.name,
    points,
    bestPossiblePoints,
    satisfaction: asPercentage(points, bestPossiblePoints)
  };
}

/**
 * Every guest's satisfaction with a set of dishes, plus the lowest and the average.
 * With no guests there is nobody to disappoint, so both numbers are 100.
 */
export function planSatisfaction(dishes: Dish[], guests: Guest[]): PlanSatisfaction {
  const perGuest = guests.map((guest) => guestSatisfaction(dishes, guest));
  if (perGuest.length === 0) {
    return { guests: [], lowest: 100, average: 100 };
  }
  const bestPossiblePoints = dishes.length * satisfactionScale.best;
  const lowestPoints = Math.min(...perGuest.map((item) => item.points));
  const totalPoints = perGuest.reduce((sum, item) => sum + item.points, 0);
  return {
    guests: perGuest,
    lowest: asPercentage(lowestPoints, bestPossiblePoints),
    average: asPercentage(totalPoints, bestPossiblePoints * perGuest.length)
  };
}
