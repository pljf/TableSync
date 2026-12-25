import type { GeneratedShoppingItem, Guest } from "../../../src/lib/domain";
import {
  assignShoppingItems,
  assignShoppingItemsWithStats,
  startingPoints,
  type ShoppingSplitStats,
  type StartingPoint
} from "../../../src/lib/shopping-engine/assign-items";
import { compareSplitQuality, isUsableCost, splitQuality, type SplitQuality } from "../../../src/lib/shopping-engine/fair-shares";
import { brokenShoppingRules } from "../../../tests/reference/shopping-cases";
import { assignShoppingItemsExactly, EXACT_ITEM_LIMIT, isSmallEnoughForExact } from "../../../tests/reference/shopping-exact";
import { assignShoppingItemsGreedy } from "../../../tests/reference/shopping-greedy";
import { digestOf } from "../measurement/menu-measurement";
import { mean, median, percentile, rounded } from "../measurement/statistics";
import type { MeasuredShoppingCase, ShoppingCaseSet } from "./cases";

/**
 * Runs the three shopping methods on the same lists and boils the outcome down.
 *
 * What a method returns for a list (who buys what, how many items and cents are
 * placed, how far it is from the fair shares) is the same on every machine. How
 * long it took is not. The summaries keep the two apart as `results` and `timing`.
 */
export type ShoppingMethod = (
  items: GeneratedShoppingItem[],
  guests: Guest[],
  initialCosts: Readonly<Record<string, number>>
) => GeneratedShoppingItem[];

export const shoppingMethods = {
  greedy: {
    label: "greedy: the split the app used before (most expensive item first, one retry; tests/reference)",
    shortLabel: "greedy",
    run: assignShoppingItemsGreedy
  },
  "fair-split": {
    label: "fair split: the app's split (four starting points, improved step by step)",
    shortLabel: "fair split",
    run: assignShoppingItems
  },
  exact: {
    label: `exact: the best possible split, only for lists of at most ${EXACT_ITEM_LIMIT} priced items (tests/reference)`,
    shortLabel: "exact",
    run: assignShoppingItemsExactly
  }
} satisfies Record<string, { label: string; shortLabel: string; run: ShoppingMethod }>;

/** What one method did with one list. */
export type MethodOutcome = {
  quality: SplitQuality;
  /** Who got each item, in list order; null for an item nobody got. */
  shoppers: Array<string | null>;
  runtimeMs: number;
};

export type ShoppingCaseMeasurement = {
  caseId: string;
  pricedItems: number;
  pricedCents: number;
  volunteers: number;
  volunteersWithoutLimit: number;
  greedy: MethodOutcome;
  fairSplit: MethodOutcome;
  /** What the fair split's search did on this list. */
  search: ShoppingSplitStats;
  /** Missing when the list is too long for the exact solver, or when the exact solver was not asked for. */
  exact?: MethodOutcome;
};

export type ShoppingTimingOptions = {
  /** How many times the two fast methods run on each list; the median time is kept. The exact solver runs once. */
  repeats: number;
  /** The clock, replaceable in tests. */
  now?: () => number;
};

function shoppersOf(split: GeneratedShoppingItem[]): Array<string | null> {
  return split.map((item) => item.assignedToGuestId ?? null);
}

/**
 * Runs one method on one list `repeats` times. Throws when the method breaks a
 * rule of the shopping split or gives two different answers for the same list,
 * because a measurement of a wrong answer is worth nothing.
 */
function runMethod(name: string, run: ShoppingMethod, item: MeasuredShoppingCase, repeats: number, now: () => number): MethodOutcome {
  const durations: number[] = [];
  let split: GeneratedShoppingItem[] | undefined;
  for (let turn = 0; turn < Math.max(1, repeats); turn += 1) {
    const started = now();
    const answer = run(item.items, item.guests, item.initialCosts);
    durations.push(now() - started);
    if (split !== undefined && JSON.stringify(shoppersOf(answer)) !== JSON.stringify(shoppersOf(split))) {
      throw new Error(`${name} gave two different answers for the same list (${item.id}).`);
    }
    split = answer;
  }
  const broken = brokenShoppingRules(item.items, split!, item.guests, item.initialCosts);
  if (broken.length > 0) {
    throw new Error(`${name} broke a rule on ${item.id}: ${broken.join("; ")}.`);
  }
  return { quality: splitQuality(split!, item.guests, item.initialCosts), shoppers: shoppersOf(split!), runtimeMs: median(durations)! };
}

type MethodName = keyof typeof shoppingMethods;
const methodsToRun: Record<MethodName, ShoppingMethod> = {
  greedy: shoppingMethods.greedy.run,
  "fair-split": shoppingMethods["fair-split"].run,
  exact: shoppingMethods.exact.run
};

/**
 * Measures the greedy pass and the fair split on one list, and the exact solver
 * too when asked and the list is small enough. `greedyFirst` says which of the
 * two fast methods goes first, so that callers can let them take turns.
 * `methods` exists so that tests can put a faulty method in and see it caught.
 */
export function measureShoppingCase(
  item: MeasuredShoppingCase,
  options: ShoppingTimingOptions & { withExact: boolean; greedyFirst: boolean },
  methods: Record<MethodName, ShoppingMethod> = methodsToRun
): ShoppingCaseMeasurement {
  const now = options.now ?? (() => performance.now());
  const fast = (name: "greedy" | "fair-split") => runMethod(name, methods[name], item, options.repeats, now);
  let greedy: MethodOutcome;
  let fairSplit: MethodOutcome;
  if (options.greedyFirst) {
    greedy = fast("greedy");
    fairSplit = fast("fair-split");
  } else {
    fairSplit = fast("fair-split");
    greedy = fast("greedy");
  }
  const exact = options.withExact && isSmallEnoughForExact(item.items) ? runMethod("exact", methods.exact, item, 1, now) : undefined;
  if (exact) {
    for (const [name, outcome] of [["greedy", greedy], ["fair-split", fairSplit]] as const) {
      if (compareSplitQuality(outcome.quality, exact.quality) > 0) {
        throw new Error(`${name} did better than the exact solver on ${item.id}, so one of them is wrong.`);
      }
    }
  }
  const usable = item.items.filter((entry) => isUsableCost(entry.estimatedCostCents));
  const volunteers = item.guests.filter((guest) => guest.canBring);
  return {
    caseId: item.id,
    pricedItems: usable.length,
    pricedCents: usable.reduce((sum, entry) => sum + (entry.estimatedCostCents ?? 0), 0),
    volunteers: volunteers.length,
    volunteersWithoutLimit: volunteers.filter((guest) => guest.preference.maxBudgetCents === undefined).length,
    greedy,
    fairSplit,
    search: assignShoppingItemsWithStats(item.items, item.guests, item.initialCosts).stats,
    exact
  };
}

/**
 * Measures every list of a set. One untimed pass over the first lists lets the
 * JavaScript engine finish compiling; after that the two fast methods take turns
 * going first, list by list, so neither always runs on a warmer machine.
 */
export function measureShoppingCases(
  cases: MeasuredShoppingCase[],
  options: ShoppingTimingOptions & { withExact: boolean }
): ShoppingCaseMeasurement[] {
  for (const item of cases.slice(0, 10)) {
    shoppingMethods.greedy.run(item.items, item.guests, item.initialCosts);
    shoppingMethods["fair-split"].run(item.items, item.guests, item.initialCosts);
  }
  return cases.map((item, index) => measureShoppingCase(item, { ...options, greedyFirst: index % 2 === 0 }));
}

type Spread = { mean: number | null; median: number | null; max: number | null };

function spreadOf(values: number[], decimals: number): Spread {
  return {
    mean: rounded(mean(values), decimals),
    median: rounded(median(values), decimals),
    max: values.length === 0 ? null : rounded(Math.max(...values), decimals)
  };
}

function percentOf(part: number, whole: number): number | null {
  return whole === 0 ? null : rounded((part * 100) / whole, 2);
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

type MethodResults = {
  itemsPlaced: number;
  itemsPlacedPercent: number | null;
  centsPlaced: number;
  centsPlacedPercent: number | null;
  listsWithEverythingPlaced: number;
  /** Distance from the fair shares per list, in cents (0 = perfectly fair). */
  fairnessGapCents: Spread;
  /** One fingerprint of every answer. Two runs with the same fingerprint returned exactly the same splits. */
  outputDigest: string;
};

type MethodTiming = { medianMs: number | null; p95Ms: number | null; maxMs: number | null; totalMs: number };

type AgainstExact = {
  /** Lists where the method is exactly as good as the best possible split, on all three levels of the goal. */
  equal: number;
  equalPercent: number | null;
  /** The lists where it is not, by the first level of the goal it falls short on. */
  fewerItems: number;
  sameItemsFewerCents: number;
  onlyLessFair: number;
  /** For the "only less fair" lists: how many cents further from the fair shares than the best split. */
  extraGapCents: Spread;
};

export type ShoppingSummary = {
  results: {
    lists: number;
    pricedItems: number;
    pricedCents: number;
    itemsPerList: Spread & { min: number | null };
    volunteersPerList: Spread & { min: number | null };
    listsWhereAVolunteerHasNoLimit: number;
    greedy: MethodResults;
    fairSplit: MethodResults;
    /** List by list: where the fair split is better than greedy, and by which level of the goal. */
    fairSplitAgainstGreedy: {
      moreItems: number;
      sameItemsMoreCents: number;
      onlyFairer: number;
      same: number;
      worse: number;
      /** The fairness gap can only be compared directly where both placed the same items and cents. */
      whereBothPlaceTheSame: { lists: number; greedyGapCents: number | null; fairSplitGapCents: number | null };
    };
    /** The work the fair split's search did per list. */
    fairSplitSearch: {
      improvementRounds: Spread;
      subsetSearches: Spread;
      listsStoppedByTheRoundLimit: number;
      bestStartingPoint: Record<StartingPoint, number>;
    };
    /** Null when the exact solver was not run. */
    againstExact: null | {
      itemLimit: number;
      listsSmallEnough: number;
      listsTooLong: number;
      exact: MethodResults;
      greedy: AgainstExact;
      fairSplit: AgainstExact;
      /** Lists where all three placed the same items and cents: their fairness gaps side by side. */
      whereAllThreePlaceTheSame: { lists: number; greedyGapCents: number | null; fairSplitGapCents: number | null; exactGapCents: number | null };
    };
  };
  timing: { greedy: MethodTiming; fairSplit: MethodTiming; exact: MethodTiming | null };
};

function methodResults(measurements: ShoppingCaseMeasurement[], pick: (item: ShoppingCaseMeasurement) => MethodOutcome): MethodResults {
  const outcomes = measurements.map(pick);
  const pricedItems = sum(measurements.map((item) => item.pricedItems));
  const pricedCents = sum(measurements.map((item) => item.pricedCents));
  const itemsPlaced = sum(outcomes.map((outcome) => outcome.quality.itemsPlaced));
  const centsPlaced = sum(outcomes.map((outcome) => outcome.quality.centsPlaced));
  return {
    itemsPlaced,
    itemsPlacedPercent: percentOf(itemsPlaced, pricedItems),
    centsPlaced,
    centsPlacedPercent: percentOf(centsPlaced, pricedCents),
    listsWithEverythingPlaced: measurements.filter((item) => pick(item).quality.itemsPlaced === item.pricedItems).length,
    fairnessGapCents: spreadOf(outcomes.map((outcome) => outcome.quality.fairnessGapCents), 2),
    outputDigest: digestOf(measurements.map((item) => `${item.caseId}:${JSON.stringify(pick(item).shoppers)}`).join("\n"))
  };
}

function methodTiming(outcomes: MethodOutcome[]): MethodTiming {
  const runtimes = outcomes.map((outcome) => outcome.runtimeMs);
  return {
    medianMs: rounded(median(runtimes), 4),
    p95Ms: rounded(percentile(runtimes, 0.95), 4),
    maxMs: runtimes.length === 0 ? null : rounded(Math.max(...runtimes), 4),
    totalMs: rounded(sum(runtimes), 3)
  };
}

function samePlacement(a: MethodOutcome, b: MethodOutcome): boolean {
  return a.quality.itemsPlaced === b.quality.itemsPlaced && a.quality.centsPlaced === b.quality.centsPlaced;
}

function againstExact(small: ShoppingCaseMeasurement[], pick: (item: ShoppingCaseMeasurement) => MethodOutcome): AgainstExact {
  const tally = { equal: 0, fewerItems: 0, sameItemsFewerCents: 0, onlyLessFair: 0 };
  const extraGap: number[] = [];
  for (const item of small) {
    const method = pick(item).quality;
    const best = item.exact!.quality;
    if (compareSplitQuality(method, best) === 0) {
      tally.equal += 1;
    } else if (method.itemsPlaced !== best.itemsPlaced) {
      tally.fewerItems += 1;
    } else if (method.centsPlaced !== best.centsPlaced) {
      tally.sameItemsFewerCents += 1;
    } else {
      tally.onlyLessFair += 1;
      extraGap.push(method.fairnessGapCents - best.fairnessGapCents);
    }
  }
  return { ...tally, equalPercent: percentOf(tally.equal, small.length), extraGapCents: spreadOf(extraGap, 2) };
}

/** Boils the measurements of many lists down to one summary. */
export function summarizeShopping(measurements: ShoppingCaseMeasurement[]): ShoppingSummary {
  const versusGreedy = { moreItems: 0, sameItemsMoreCents: 0, onlyFairer: 0, same: 0, worse: 0 };
  for (const item of measurements) {
    const verdict = compareSplitQuality(item.fairSplit.quality, item.greedy.quality);
    if (verdict < 0) {
      versusGreedy.worse += 1;
    } else if (verdict === 0) {
      versusGreedy.same += 1;
    } else if (item.fairSplit.quality.itemsPlaced !== item.greedy.quality.itemsPlaced) {
      versusGreedy.moreItems += 1;
    } else if (item.fairSplit.quality.centsPlaced !== item.greedy.quality.centsPlaced) {
      versusGreedy.sameItemsMoreCents += 1;
    } else {
      versusGreedy.onlyFairer += 1;
    }
  }
  const bothPlaceTheSame = measurements.filter((item) => samePlacement(item.greedy, item.fairSplit));
  const gapOf = (items: ShoppingCaseMeasurement[], pick: (item: ShoppingCaseMeasurement) => MethodOutcome) =>
    rounded(mean(items.map((item) => pick(item).quality.fairnessGapCents)), 2);

  const bestStartingPoint = Object.fromEntries(startingPoints.map((start) => [start, 0])) as Record<StartingPoint, number>;
  for (const item of measurements) {
    if (item.search.bestStart !== undefined) {
      bestStartingPoint[item.search.bestStart] += 1;
    }
  }

  const small = measurements.filter((item) => item.exact !== undefined);
  const allThreePlaceTheSame = small.filter((item) => samePlacement(item.greedy, item.exact!) && samePlacement(item.fairSplit, item.exact!));
  const items = measurements.map((item) => item.pricedItems);
  const volunteers = measurements.map((item) => item.volunteers);

  return {
    results: {
      lists: measurements.length,
      pricedItems: sum(items),
      pricedCents: sum(measurements.map((item) => item.pricedCents)),
      itemsPerList: { ...spreadOf(items, 2), min: items.length === 0 ? null : Math.min(...items) },
      volunteersPerList: { ...spreadOf(volunteers, 2), min: volunteers.length === 0 ? null : Math.min(...volunteers) },
      listsWhereAVolunteerHasNoLimit: measurements.filter((item) => item.volunteersWithoutLimit > 0).length,
      greedy: methodResults(measurements, (item) => item.greedy),
      fairSplit: methodResults(measurements, (item) => item.fairSplit),
      fairSplitAgainstGreedy: {
        ...versusGreedy,
        whereBothPlaceTheSame: {
          lists: bothPlaceTheSame.length,
          greedyGapCents: gapOf(bothPlaceTheSame, (item) => item.greedy),
          fairSplitGapCents: gapOf(bothPlaceTheSame, (item) => item.fairSplit)
        }
      },
      fairSplitSearch: {
        improvementRounds: spreadOf(measurements.map((item) => item.search.improvementRounds), 2),
        subsetSearches: spreadOf(measurements.map((item) => item.search.subsetSearches), 2),
        listsStoppedByTheRoundLimit: measurements.filter((item) => item.search.stoppedEarly).length,
        bestStartingPoint
      },
      againstExact:
        small.length === 0
          ? null
          : {
              itemLimit: EXACT_ITEM_LIMIT,
              listsSmallEnough: small.length,
              listsTooLong: measurements.length - small.length,
              exact: methodResults(small, (item) => item.exact!),
              greedy: againstExact(small, (item) => item.greedy),
              fairSplit: againstExact(small, (item) => item.fairSplit),
              whereAllThreePlaceTheSame: {
                lists: allThreePlaceTheSame.length,
                greedyGapCents: gapOf(allThreePlaceTheSame, (item) => item.greedy),
                fairSplitGapCents: gapOf(allThreePlaceTheSame, (item) => item.fairSplit),
                exactGapCents: gapOf(allThreePlaceTheSame, (item) => item.exact!)
              }
            }
    },
    timing: {
      greedy: methodTiming(measurements.map((item) => item.greedy)),
      fairSplit: methodTiming(measurements.map((item) => item.fairSplit)),
      exact: small.length === 0 ? null : methodTiming(small.map((item) => item.exact!))
    }
  };
}

/** How many seeded rooms became a list, and why the others did not. */
export function roomCounts(sets: ShoppingCaseSet[]): Pick<ShoppingCaseSet, "rooms" | "roomsWithoutPlan" | "roomsWithoutVolunteer" | "roomsWithoutGroceries"> & { lists: number } {
  return {
    rooms: sum(sets.map((set) => set.rooms)),
    roomsWithoutPlan: sum(sets.map((set) => set.roomsWithoutPlan)),
    roomsWithoutVolunteer: sum(sets.map((set) => set.roomsWithoutVolunteer)),
    roomsWithoutGroceries: sum(sets.map((set) => set.roomsWithoutGroceries)),
    lists: sum(sets.map((set) => set.cases.length))
  };
}
