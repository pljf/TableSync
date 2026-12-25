import type { GeneratedShoppingItem, Guest } from "@/lib/domain";

/**
 * What "fair" means for the shopping split, and how a split is judged.
 *
 * Fair is equal dollars per volunteer, within each volunteer's limit: everyone
 * pays the same amount, except that nobody pays more than their limit and nobody
 * pays less than their claimed Potluck dishes already cost. When a limit holds
 * someone below the equal amount, the others share what is left equally.
 * A volunteer who gave no limit is treated like everyone else; they only pay more
 * than the others once the others have reached their limits.
 *
 * Example: $45 of groceries, Ana's limit is $10, Ben's is $40, Cy gave none.
 * $15 each would be equal, but Ana stops at $10, so Ben and Cy share the other
 * $35: the fair shares are $10, $17.50 and $17.50.
 *
 * A split is judged by three things, in this order: how many items have a shopper,
 * how many cents those items cost, and how close every volunteer is to their fair
 * share.
 */

/** A guest who can bring groceries, reduced to the three things the split needs. */
export type Volunteer = {
  id: string;
  /** What their claimed Potluck dishes already cost. Groceries are added on top. */
  startCents: number;
  /** The most they are willing to pay in total. Infinity when they gave no limit. */
  limitCents: number;
};

/** Orders ids the way the split always has (see the greedy pass), with a last step so that two different ids never tie. */
export function compareIds(a: string, b: string): number {
  return a.localeCompare(b) || (a < b ? -1 : a > b ? 1 : 0);
}

/**
 * The guests who can bring groceries, ordered by id. Every part of the split
 * works on this list, so the order in which guests arrive never changes a result.
 */
export function volunteersOf(guests: readonly Guest[], initialCosts: Readonly<Record<string, number>> = {}): Volunteer[] {
  return guests
    .filter((guest) => guest.canBring)
    .map((guest) => ({
      id: guest.id,
      startCents: Object.hasOwn(initialCosts, guest.id) ? initialCosts[guest.id] : 0,
      limitCents: guest.preference.maxBudgetCents ?? Infinity
    }))
    .sort((a, b) => compareIds(a.id, b.id));
}

/** An item can only be checked against a limit when its cost is a known amount of 0 or more. */
export function isUsableCost(cost: number | undefined): cost is number {
  return cost !== undefined && Number.isFinite(cost) && cost >= 0;
}

/**
 * Fair shares, kept exact. A fair share can be a fraction of a cent ($35 between
 * two people is fine, $35 between three is not), so every share is returned
 * multiplied by `scale`, which makes all of them whole numbers whenever the
 * inputs are whole cents. A volunteer's fair share in cents is scaledShares / scale.
 */
export type FairShares = { scale: number; scaledShares: number[] };

/**
 * The fair share of each volunteer when together they pay `totalCents`
 * (claimed Potluck dishes included).
 *
 * Picture one common level that rises from zero. Each volunteer pays the level,
 * but never less than what they already pay and never more than their limit.
 * The level stops where the payments add up to the total. This is the split
 * that makes the payments as equal as the limits allow.
 *
 * A total below what the volunteers already pay returns what they already pay;
 * a total above every limit returns the most each can pay.
 */
export function fairShares(volunteers: readonly Volunteer[], totalCents: number): FairShares {
  const lowest = volunteers.map((volunteer) => volunteer.startCents);
  const highest = volunteers.map((volunteer) => Math.max(volunteer.limitCents, volunteer.startCents));
  const paidAt = (level: number) =>
    volunteers.reduce((sum, _volunteer, index) => sum + Math.min(highest[index], Math.max(lowest[index], level)), 0);

  // Between two neighbouring amounts in this list, the same volunteers move with the level.
  const steps = [...new Set([...lowest, ...highest.filter((amount) => Number.isFinite(amount))])].sort((a, b) => a - b);
  if (steps.length === 0 || paidAt(steps[0]) >= totalCents) {
    return { scale: 1, scaledShares: lowest };
  }
  let below = steps[0];
  let above = Infinity;
  for (const step of steps.slice(1)) {
    if (paidAt(step) >= totalCents) {
      above = step;
      break;
    }
    below = step;
  }

  // The level ends between `below` and `above`. Volunteers who move with it there all pay the same.
  const moves = volunteers.map((_volunteer, index) => lowest[index] <= below && highest[index] >= above);
  const scale = moves.filter(Boolean).length;
  if (scale === 0) {
    return { scale: 1, scaledShares: highest };
  }
  const levelTimesScale = scale * below + (totalCents - paidAt(below));
  return {
    scale,
    scaledShares: volunteers.map((_volunteer, index) =>
      moves[index] ? levelTimesScale : scale * (highest[index] <= below ? highest[index] : lowest[index]))
  };
}

/** How good a split is. Compare two of them with `compareSplitQuality`. */
export type SplitQuality = {
  /** How many items have a shopper. */
  itemsPlaced: number;
  /** What those items cost together. */
  centsPlaced: number;
  /**
   * The distance from the fair shares in cents: the root mean square of
   * "what a volunteer pays minus their fair share". 0 means perfectly fair.
   */
  fairnessGapCents: number;
  /**
   * The same distance kept exact, so that two splits can be compared without
   * rounding: the sum over volunteers of (scale x paid - scale x fair share) squared.
   */
  scaledSquaredGap: number;
  scale: number;
  /** What each volunteer pays, claimed Potluck dishes included, in the order of `volunteersOf`. */
  paidCents: number[];
};

/** Judges a split from what each volunteer pays. `paidCents` follows the order of `volunteers`. */
export function qualityOfPayments(
  volunteers: readonly Volunteer[],
  paidCents: readonly number[],
  itemsPlaced: number,
  centsPlaced: number
): SplitQuality {
  const { scale, scaledShares } = fairShares(volunteers, paidCents.reduce((sum, paid) => sum + paid, 0));
  const scaledSquaredGap = paidCents.reduce((sum, paid, index) => sum + (scale * paid - scaledShares[index]) ** 2, 0);
  return {
    itemsPlaced,
    centsPlaced,
    fairnessGapCents: volunteers.length === 0 ? 0 : Math.sqrt(scaledSquaredGap / (scale * scale) / volunteers.length),
    scaledSquaredGap,
    scale,
    paidCents: [...paidCents]
  };
}

/**
 * Judges a finished split. An item counts as placed when it has a shopper. Its
 * cost counts toward that shopper's payment when the shopper is one of the
 * volunteers and the cost is known.
 */
export function splitQuality(
  items: ReadonlyArray<Pick<GeneratedShoppingItem, "estimatedCostCents" | "assignedToGuestId">>,
  guests: readonly Guest[],
  initialCosts: Readonly<Record<string, number>> = {}
): SplitQuality {
  const volunteers = volunteersOf(guests, initialCosts);
  const place = new Map(volunteers.map((volunteer, index) => [volunteer.id, index]));
  const paidCents = volunteers.map((volunteer) => volunteer.startCents);
  let itemsPlaced = 0;
  let centsPlaced = 0;
  for (const item of items) {
    if (item.assignedToGuestId === undefined) {
      continue;
    }
    const cost = isUsableCost(item.estimatedCostCents) ? item.estimatedCostCents : 0;
    itemsPlaced += 1;
    centsPlaced += cost;
    const index = place.get(item.assignedToGuestId);
    if (index !== undefined) {
      paidCents[index] += cost;
    }
  }
  return qualityOfPayments(volunteers, paidCents, itemsPlaced, centsPlaced);
}

/**
 * Above 0 when `a` is the better split, below 0 when `b` is, 0 when they are
 * equally good. More items placed wins; then more cents placed; then the smaller
 * distance from the fair shares.
 */
export function compareSplitQuality(a: SplitQuality, b: SplitQuality): number {
  if (a.itemsPlaced !== b.itemsPlaced) {
    return a.itemsPlaced - b.itemsPlaced;
  }
  if (a.centsPlaced !== b.centsPlaced) {
    return a.centsPlaced - b.centsPlaced;
  }
  // Both sides are brought to the same scale before they are compared.
  const gapA = a.scaledSquaredGap * b.scale * b.scale;
  const gapB = b.scaledSquaredGap * a.scale * a.scale;
  return gapA === gapB ? 0 : gapA < gapB ? 1 : -1;
}
