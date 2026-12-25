import type { GeneratedPlan } from "@/lib/domain";
import { satisfactionScale } from "@/lib/menu-engine/guest-satisfaction";

/** A complete menu the search found, with the key that identifies its set of dishes. */
export type Candidate = GeneratedPlan & {
  key: string;
};

/**
 * Alternatives are only shown as "different kinds of menu" while they score
 * within this many points of the best menu.
 */
export const DIVERSITY_SCORE_WINDOW = 10;

/** True when `a` comes before `b` in the ranking: higher score first, then the smaller key. */
export function outranks(a: Candidate, b: Candidate): boolean {
  return a.score > b.score || (a.score === b.score && a.key.localeCompare(b.key) < 0);
}

/** Menus that differ only in their drink or hotpot sauces belong to the same family. */
export function candidateFamilyKey(candidate: Candidate): string {
  return candidate.dishes
    .map(({ dish }) => dish)
    .filter((dish) => dish.category !== "DRINK" && dish.hotpotRole !== "SAUCE")
    .map((dish) => dish.id)
    .sort()
    .join("|");
}

/**
 * Picks up to three plans to show. First the best menu of each of the best
 * families, as long as they are within the diversity window of the best score,
 * so the options are really different meals. Then, if fewer than three were
 * found that way, the next best menus overall.
 */
export function selectTopCandidates(candidates: Candidate[]): GeneratedPlan[] {
  const ranked = candidates.sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
  const selected = new Map<string, Candidate>();
  const selectedFamilies = new Set<string>();
  const diversityFloor = (ranked[0]?.score ?? 0) - DIVERSITY_SCORE_WINDOW;

  for (const candidate of ranked) {
    if (candidate.score < diversityFloor) {
      break;
    }
    const familyKey = candidateFamilyKey(candidate);
    if (!selectedFamilies.has(familyKey)) {
      selected.set(candidate.key, candidate);
      selectedFamilies.add(familyKey);
    }
    if (selected.size >= 3) {
      break;
    }
  }

  for (const candidate of ranked) {
    if (!selected.has(candidate.key)) {
      selected.set(candidate.key, candidate);
    }
    if (selected.size >= 3) {
      break;
    }
  }

  return [...selected.values()].map((candidate) => ({
    title: candidate.title,
    summary: candidate.summary,
    score: candidate.score,
    estimatedCostCents: candidate.estimatedCostCents,
    warnings: candidate.warnings,
    dishes: candidate.dishes
  }));
}

/**
 * What makes one menu better than another, most important first. All four are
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
  /** The estimated cost. Lower is better. */
  costCents: number;
};

/** A complete menu the search found, with its rank and the key that identifies its set of dishes. */
export type RankedCandidate = GeneratedPlan & {
  key: string;
  rank: MenuRank;
};

/**
 * A different kind of menu is only offered as an alternative while it costs the
 * least satisfied guest at most this many points: one step on the ladder in one
 * course, such as a liked dish becoming a merely fine one.
 */
export const DIVERSITY_WINDOW_POINTS = 2;

/**
 * Menus that differ only in their drink or their sauces are the same meal with a
 * different accompaniment, so they belong to one family.
 */
export function menuFamilyKey(plan: Pick<GeneratedPlan, "dishes">): string {
  return plan.dishes
    .map(({ dish }) => dish)
    .filter((dish) => dish.category !== "DRINK" && dish.category !== "SAUCE" && dish.hotpotRole !== "SAUCE")
    .map((dish) => dish.id)
    .sort()
    .join("|");
}

/** Negative when `a` is the better menu, positive when `b` is, 0 when they are equal on all four counts. */
export function compareRanks(a: MenuRank, b: MenuRank): number {
  return (
    b.lowestPoints - a.lowestPoints ||
    b.totalPoints - a.totalPoints ||
    b.tableAppeal - a.tableAppeal ||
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
 * guest 65.8%, average guest 73.0%". Table appeal and cost are not in it.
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

/**
 * Picks up to three plans to show from menus ranked by the least satisfied
 * guest first. First the best menu of each of the best families, as long as the
 * least satisfied guest loses no more than the diversity window compared with
 * the best menu, so the options are really different meals. Then, if fewer than
 * three were found that way, the next best menus overall.
 *
 * Menus that are equal on every count keep the order they were given in, which
 * is the order the search met them.
 */
export function selectPlansToShow(candidates: RankedCandidate[]): GeneratedPlan[] {
  const ranked = [...candidates].sort((a, b) => compareRanks(a.rank, b.rank));
  const selected = new Map<string, RankedCandidate>();
  const selectedFamilies = new Set<string>();
  const diversityFloor = (ranked[0]?.rank.lowestPoints ?? 0) - DIVERSITY_WINDOW_POINTS;

  for (const candidate of ranked) {
    if (candidate.rank.lowestPoints < diversityFloor) {
      break;
    }
    const familyKey = menuFamilyKey(candidate);
    if (!selectedFamilies.has(familyKey)) {
      selected.set(candidate.key, candidate);
      selectedFamilies.add(familyKey);
    }
    if (selected.size >= 3) {
      break;
    }
  }

  for (const candidate of ranked) {
    if (!selected.has(candidate.key)) {
      selected.set(candidate.key, candidate);
    }
    if (selected.size >= 3) {
      break;
    }
  }

  return [...selected.values()].map((candidate) => ({
    title: candidate.title,
    summary: candidate.summary,
    score: candidate.score,
    estimatedCostCents: candidate.estimatedCostCents,
    warnings: candidate.warnings,
    dishes: candidate.dishes
  }));
}
