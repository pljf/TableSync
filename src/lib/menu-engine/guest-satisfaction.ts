import type { Dish, EventType, Guest } from "@/lib/domain";
import { eventFormats } from "@/lib/event-formats";
import { dishMatchesTerms, evaluateDishForGuest, type DishGuestSafety } from "@/lib/menu-engine/constraints";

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

/**
 * Whether one guest can eat one dish, and the points from 0 to 6 they give it.
 * `mayObject` says that their votes point at this dish; it then counts as disliked.
 * `safety` can be passed in when it is already known.
 */
export function rateDishForGuest(
  dish: Dish,
  guest: Guest,
  mayObject = false,
  safety: DishGuestSafety = evaluateDishForGuest(dish, guest)
): { safe: boolean; points: number } {
  if (!safety.safe) {
    // Liking an ingredient does not help if the guest cannot eat the dish.
    return { safe: false, points: satisfactionScale.cannotEat };
  }

  const liked = dishMatchesTerms(dish, guest.preference.likes).length > 0;
  const disliked = mayObject || dishMatchesTerms(dish, guest.preference.dislikes).length > 0;
  return {
    safe: true,
    points:
      satisfactionScale.canEat +
      (liked ? satisfactionScale.likedBonus : 0) -
      (disliked ? satisfactionScale.dislikedPenalty : 0) -
      (safety.requiresSpiceAdjustment ? satisfactionScale.spiceAdjustmentPenalty : 0)
  };
}

/** Points from 0 to 6 that one guest gives one dish. */
export function dishPointsForGuest(dish: Dish, guest: Guest): number {
  return rateDishForGuest(dish, guest).points;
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

/** The lowest and the average of a list of guests who all have the same best possible points. */
function summarize(perGuest: GuestSatisfaction[], bestPossiblePoints: number): PlanSatisfaction {
  // With no guests there is nobody to disappoint, so both numbers are 100.
  if (perGuest.length === 0) {
    return { guests: [], lowest: 100, average: 100 };
  }
  const lowestPoints = Math.min(...perGuest.map((item) => item.points));
  const totalPoints = perGuest.reduce((sum, item) => sum + item.points, 0);
  return {
    guests: perGuest,
    lowest: asPercentage(lowestPoints, bestPossiblePoints),
    average: asPercentage(totalPoints, bestPossiblePoints * perGuest.length)
  };
}

/**
 * The whole table: every dish counts for every guest, so a dish a guest cannot
 * eat pulls their number down even when the same course has something they love.
 * Plans are not ranked by this; it is kept as a second view for measuring.
 */
export function planSatisfaction(dishes: Dish[], guests: Guest[]): PlanSatisfaction {
  return summarize(
    guests.map((guest) => guestSatisfaction(dishes, guest)),
    dishes.length * satisfactionScale.best
  );
}

const dinnerCourses = ["MAIN", "SIDE", "DESSERT", "DRINK"];
const hotpotCourses = ["BROTH", "PROTEIN", "VEGETABLE", "STAPLE", "SAUCE", "DRINK"];

/** The courses a format's menu is made of. A guest is rated on every one of them, served or not. */
export function menuCourses(eventType: EventType): string[] {
  if (eventType === "DINNER") {
    return [...dinnerCourses];
  }
  if (eventType === "HOTPOT") {
    return [...hotpotCourses];
  }
  return [...new Set((eventFormats[eventType]?.slots ?? []).map((slot) => slot.category))];
}

/** The course a dish is served in: its hotpot role at a Hotpot, its category everywhere else. */
export function courseOfDish(dish: Dish, eventType: EventType): string {
  return eventType === "HOTPOT" ? (dish.hotpotRole ?? dish.category) : dish.category;
}

/**
 * The points one guest gets from a menu: in each course of the format, the
 * rating of the best dish they can have. A course with nothing for them, or a
 * course that is not served at all, gives 0, because either way they go without.
 */
export function guestCoursePoints(dishes: Dish[], guest: Guest, eventType: EventType): number {
  const bestByCourse = new Map(menuCourses(eventType).map((course) => [course, 0]));
  for (const dish of dishes) {
    const course = courseOfDish(dish, eventType);
    const best = bestByCourse.get(course);
    if (best !== undefined) {
      bestByCourse.set(course, Math.max(best, dishPointsForGuest(dish, guest)));
    }
  }
  let points = 0;
  for (const best of bestByCourse.values()) {
    points += best;
  }
  return points;
}

/**
 * Every guest's satisfaction with a menu, course by course, plus the lowest and
 * the average. This is what plans are ranked by: nobody is counted as unhappy
 * about a dish they would not have picked, only about a course that leaves them
 * with a poor choice or none.
 */
export function courseSatisfaction(eventType: EventType, dishes: Dish[], guests: Guest[]): PlanSatisfaction {
  const bestPossiblePoints = menuCourses(eventType).length * satisfactionScale.best;
  return summarize(
    guests.map((guest) => {
      const points = guestCoursePoints(dishes, guest, eventType);
      return {
        guestId: guest.id,
        guestName: guest.name,
        points,
        bestPossiblePoints,
        satisfaction: asPercentage(points, bestPossiblePoints)
      };
    }),
    bestPossiblePoints
  );
}
