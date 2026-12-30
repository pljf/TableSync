/**
 * How often a made-up group gets no menu, why, and whether the report can offer
 * something else: measured with all dishes, and without the eight that were
 * added so that no listed need can leave a group without a menu.
 */
import type { Dish, EventType, NoSolutionReport } from "../../../src/lib/domain";
import { explainNoMenu } from "../../../src/lib/menu-engine/explain-no-menu";
import { generateMenuPlans } from "../../../src/lib/menu-engine/generate-menu-plans";
import { generateCases } from "../measurement/guest-groups";
import { median, percentile, rounded } from "../measurement/statistics";

export const addedDishes = [
  "ginger-hotpot-broth", "hotpot-lentil-balls", "hotpot-chickpea-cakes", "hotpot-corn-carrots",
  "hotpot-garlic-parsley-sauce", "hotpot-ginger-onion-sauce", "bean-rice-bake", "lentil-potato-pie"
];

export type NoMenuCase = {
  /** Null when the group gets a menu. */
  reason: "budget" | "needs" | null;
  /** How many needs the reason has: 1 when one need is enough on its own. Null unless the needs are the reason. */
  needsInReason: number | null;
  /** How many other formats have a menu for the same guests and budget. */
  otherFormats: number | null;
  /** Wall-clock time to work out the report. Depends on the machine. */
  explainMs: number | null;
};

/** What the report tells one group, or that it gets a menu. */
export function measureNoMenu(eventType: EventType, dishes: Dish[], rooms: number, baseSeed: number, now: () => number = () => performance.now()): NoMenuCase[] {
  return generateCases(eventType, rooms, baseSeed).map(({ room, guests }) => {
    const input = { room, guests, dishes };
    const result = generateMenuPlans(input);
    if (result.kind === "success") {
      return { reason: null, needsInReason: null, otherFormats: null, explainMs: null };
    }
    const start = now();
    const { blockers, otherFormats } = explainNoMenu(input);
    const explainMs = now() - start;
    return { ...reasonOf({ ...result.report, blockers }), otherFormats: otherFormats.length, explainMs };
  });
}

function reasonOf({ blockers = [], closestOverBudgetPlan }: NoSolutionReport): Pick<NoMenuCase, "reason" | "needsInReason"> {
  // A menu that only costs too much, or needs that leave none: every report must say one of the two.
  if ((blockers.length > 0) === (closestOverBudgetPlan !== undefined)) {
    throw new Error("A report must name either needs or a menu over the budget.");
  }
  return blockers.length > 0 ? { reason: "needs", needsInReason: blockers[0].needs.length } : { reason: "budget", needsInReason: null };
}

export function summarizeNoMenu(cases: NoMenuCase[]) {
  const without = cases.filter((item) => item.reason !== null);
  const needs = without.filter((item) => item.reason === "needs");
  const times = without.map((item) => item.explainMs!);
  const count = (list: NoMenuCase[], matches: (item: NoMenuCase) => boolean) => list.filter(matches).length;
  return {
    results: {
      rooms: cases.length,
      withMenu: cases.length - without.length,
      withoutMenu: without.length,
      onlyTheBudgetIsTooLow: without.length - needs.length,
      needsLeaveNoMenuAtAnyPrice: needs.length,
      /** Of the rooms above: one need is enough, or two, three, or more needs together. */
      needsInTheReason: {
        one: count(needs, (item) => item.needsInReason === 1),
        two: count(needs, (item) => item.needsInReason === 2),
        three: count(needs, (item) => item.needsInReason === 3),
        more: count(needs, (item) => item.needsInReason! > 3)
      },
      anotherFormatHasAMenu: count(without, (item) => item.otherFormats! > 0)
    },
    timing: { reports: times.length, medianMs: rounded(median(times), 2), p95Ms: rounded(percentile(times, 0.95), 2), maxMs: times.length > 0 ? rounded(Math.max(...times), 2) : null }
  };
}
export type NoMenuSummary = ReturnType<typeof summarizeNoMenu>;
