import type { GeneratedPlan } from "@/lib/domain";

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
