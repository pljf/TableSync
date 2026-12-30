import { createHash } from "node:crypto";
import type {
  Dish,
  EventType,
  GeneratedPlan,
  GenerateMenuInput,
  MenuGenerationResult,
  NoSolutionIssueCode
} from "../../../src/lib/domain";
import { courseSatisfaction, dishPointsForGuest, planSatisfaction } from "../../../src/lib/menu-engine/guest-satisfaction";
import type { MenuSearchStats } from "../../../src/lib/menu-engine/search-stats";
import { scaleCatalog } from "./catalogs";
import { generateCases, type MeasuredCase } from "./guest-groups";
import { countPossibleMenus } from "../../../src/lib/menu-engine/search-space";
import { mean, median, percentile, rounded } from "./statistics";

/** Any menu engine that can be measured: it returns the usual result and a count of its work. */
export type MeasurableMenuEngine = (input: GenerateMenuInput) => {
  result: MenuGenerationResult;
  stats: MenuSearchStats;
};

/** How different the three menus offered to one room are from each other. */
export type MenuVariety = {
  /** How many different sets of main dishes they have: 3 is three different meals, 1 is the same mains every time. */
  setsOfMains: number;
  /** True when no main dish is in more than one of them. */
  noMainTwice: boolean;
  /** How many different drinks the three menus have. */
  drinks: number;
  /** How many different dishes they hold together. */
  dishes: number;
};

/** What was recorded for one made-up room. */
export type CaseMeasurement = {
  caseId: string;
  planFound: boolean;
  /** Why no plan was found. Empty when one was. A room can have several reasons. */
  noSolutionReasons: NoSolutionIssueCode[];
  plansReturned: number;
  combinationsChecked: number;
  /** Partly built menus the engine dropped early, by reason. All zero for an engine that tries everything. */
  branchesCut: MenuSearchStats["branchesCut"];
  /**
   * The top plan's least satisfied guest, 0 to 100, counted course by course: each
   * guest's best dish in every course. This is what plans are ranked by. Null when there is no plan.
   */
  lowestCourseSatisfaction: number | null;
  /** The top plan's mean guest satisfaction, 0 to 100, counted course by course. Null when there is no plan. */
  averageCourseSatisfaction: number | null;
  /** The top plan's least satisfied guest, 0 to 100, over the whole table: every dish counts for every guest. */
  lowestGuestSatisfaction: number | null;
  /** The top plan's mean guest satisfaction, 0 to 100, over the whole table. */
  averageGuestSatisfaction: number | null;
  /** The top plan's dishes: their sorted ids, how many there are, and the estimated cost. Null when there is no plan. */
  topPlanKey: string | null;
  topPlanDishes: number | null;
  topPlanCostCents: number | null;
  /** True when the top plan has at least one dish that at least one guest cannot eat. */
  topPlanHasDishSomeoneCannotEat: boolean | null;
  /** The top plan's cost as a percentage of the room budget. Null without a plan or without a budget. */
  budgetUsePercent: number | null;
  /** Null when the room did not get three menus. */
  variety: MenuVariety | null;
  /** Median wall-clock time of the repeated runs, in milliseconds. Depends on the machine. */
  runtimeMs: number;
  /** A fingerprint of the complete engine answer. Any change in the answer changes it. */
  resultDigest: string;
};

type ShareOfRooms = { rooms: number; percent: number | null };

export type FormatSummary = {
  eventType: EventType;
  rooms: number;
  /** The same on every machine for the same code, seed and settings. */
  results: {
    plansFound: number;
    plansFoundPercent: number;
    /** Number of rooms that reported each reason. */
    noSolutionReasons: Partial<Record<NoSolutionIssueCode, number>>;
    plansPerSolvedRoom: number | null;
    combinationsChecked: { mean: number | null; median: number | null; max: number | null; total: number };
    /** Mean number of partly built menus dropped early per room, by reason. */
    branchesCutPerRoom: { budget: number | null; coverage: number | null; score: number | null; similar: number | null };
    /** Counted course by course (each guest's best dish per course): what plans are ranked by. */
    lowestCourseSatisfaction: { mean: number | null; worstRoom: number | null };
    averageCourseSatisfaction: { mean: number | null };
    /** Counted over the whole table (every dish for every guest): the measure the first baseline used. */
    lowestGuestSatisfaction: { mean: number | null; worstRoom: number | null };
    averageGuestSatisfaction: { mean: number | null };
    budgetUsePercent: { mean: number | null; rooms: number };
    /** How different the offered menus are from each other, over the rooms that got three. */
    variety: {
      rooms: number;
      /** Rooms whose three menus have three different sets of main dishes. */
      threeSetsOfMains: ShareOfRooms;
      /** Rooms whose three menus all have the same main dishes. */
      sameMainsEveryTime: ShareOfRooms;
      /** Rooms in which no main dish is in more than one of the three menus. */
      noMainTwice: ShareOfRooms;
      /** Rooms whose three menus have three different drinks. */
      threeDrinks: ShareOfRooms;
      /** Mean number of different dishes in the three menus together. */
      dishes: number | null;
    };
    /** One fingerprint for every answer of this format. Two engines with the same value returned identical plans. */
    outputDigest: string;
  };
  /** Depends on the machine. Only compare timings taken in the same run. */
  timing: { medianMs: number | null; p95Ms: number | null; maxMs: number | null; totalMs: number };
};

/**
 * What changing the ranking did to the first plan of each room. "Before" and
 * "after" are two engines that allow exactly the same menus and only rank them
 * differently, measured on the same rooms.
 */
export type RankingComparison = {
  eventType: EventType;
  rooms: number;
  /** True when every room got a plan from both engines or from neither. */
  samePlanFound: boolean;
  /** Rooms where both engines returned a plan. Every number below is about these rooms. */
  roomsWithPlans: number;
  /** In how many of them the first plan is a different set of dishes. */
  firstPlanDiffers: { rooms: number; percent: number | null };
  /** The least satisfied guest of the first plan, counted course by course, 0 to 100. */
  leastSatisfiedGuest: {
    before: number | null;
    after: number | null;
    betterRooms: number;
    sameRooms: number;
    worseRooms: number;
    /** Mean gain in the rooms where the guest is better off. */
    gainWhereBetter: number | null;
  };
  /** The mean guest of the first plan, counted course by course, 0 to 100. */
  averageGuest: { before: number | null; after: number | null };
  /** The same two numbers over the whole table, where every dish counts for every guest. */
  wholeTable: { lowest: { before: number | null; after: number | null }; average: { before: number | null; after: number | null } };
  /** Percentage of first plans with a dish that at least one guest cannot eat. */
  withDishSomeoneCannotEatPercent: { before: number | null; after: number | null };
  dishesPerPlan: { before: number | null; after: number | null };
  costCents: { before: number | null; after: number | null };
  budgetUsePercent: { before: number | null; after: number | null; rooms: number };
};

/** How a faster engine did against the reference on the same rooms in the same run. */
export type EngineComparison = {
  eventType: EventType;
  rooms: number;
  /** True when both engines returned exactly the same answer for every room. */
  identicalAnswers: boolean;
  combinationsChecked: { reference: number; candidate: number; timesFewer: number | null };
  /** Time for all rooms together. Depends on the machine; both engines ran in the same process. */
  totalMs: { reference: number; candidate: number; timesFaster: number | null };
  medianMs: { reference: number | null; candidate: number | null; timesFaster: number | null };
};

export type GrowthMeasurement = {
  eventType: EventType;
  /** 1 is the real catalog, 2 is twice as many dishes, and so on. */
  catalogSize: number;
  dishes: number;
  /** Complete menus the format allows with this catalog when no guest rules out a dish (by formula). */
  possibleMenus: number;
  rooms: number;
  plansFound: number;
  combinationsChecked: { mean: number | null; max: number | null };
  timing: { medianMs: number | null; maxMs: number | null; totalMs: number };
};

/** JSON text with object keys in sorted order, so equal values always give equal text. */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function digestOf(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** Compares the menus offered to one room. Null unless there are three. */
export function varietyOf(plans: GeneratedPlan[]): MenuVariety | null {
  if (plans.length !== 3) {
    return null;
  }
  const idsOf = (plan: GeneratedPlan, counts: (dish: Dish) => boolean) =>
    plan.dishes.map(({ dish }) => dish).filter(counts).map((dish) => dish.id).sort();
  const mains = plans.map((plan) => idsOf(plan, (dish) => dish.category === "MAIN"));
  return {
    setsOfMains: new Set(mains.map((ids) => ids.join("|"))).size,
    noMainTwice: new Set(mains.flat()).size === mains.flat().length,
    drinks: new Set(plans.flatMap((plan) => idsOf(plan, (dish) => dish.category === "DRINK"))).size,
    dishes: new Set(plans.flatMap((plan) => idsOf(plan, () => true))).size
  };
}

export type TimingOptions = {
  /** How many times each room is run; the median time is kept. */
  repeats: number;
  /** A run slower than this is not repeated: its timing noise is small next to its length. */
  singleRunAboveMs?: number;
  /** The clock, replaceable in tests. */
  now?: () => number;
};

/**
 * Runs the engine on one room `repeats` times and records what it returned.
 * Throws if two runs of the same room give different answers: the engine must be deterministic.
 */
export function measureCase(
  engine: MeasurableMenuEngine,
  item: MeasuredCase,
  dishes: Dish[],
  options: TimingOptions
): CaseMeasurement {
  const now = options.now ?? (() => performance.now());
  const input: GenerateMenuInput = { room: item.room, guests: item.guests, dishes };
  const durations: number[] = [];
  let firstRun: ReturnType<MeasurableMenuEngine> | undefined;
  let lastRun: ReturnType<MeasurableMenuEngine> | undefined;
  for (let run = 0; run < Math.max(1, options.repeats); run += 1) {
    const started = now();
    lastRun = engine(input);
    durations.push(now() - started);
    firstRun ??= lastRun;
    if (options.singleRunAboveMs !== undefined && durations[0] > options.singleRunAboveMs) {
      break;
    }
  }

  const { result, stats } = firstRun!;
  const resultDigest = digestOf(stableStringify(result));
  if (
    digestOf(stableStringify(lastRun!.result)) !== resultDigest ||
    stableStringify(lastRun!.stats) !== stableStringify(stats)
  ) {
    throw new Error(`The engine gave two different answers for the same room (${item.id}).`);
  }

  const topPlan = result.kind === "success" ? result.plans[0] : undefined;
  const topDishes = topPlan?.dishes.map(({ dish }) => dish);
  const satisfaction = topDishes ? planSatisfaction(topDishes, item.guests) : undefined;
  const byCourse = topDishes ? courseSatisfaction(item.room.eventType, topDishes, item.guests) : undefined;
  const budget = item.room.totalBudgetCents;

  return {
    caseId: item.id,
    planFound: result.kind === "success",
    noSolutionReasons: result.kind === "no-solution" ? [...new Set(result.report.issues.map((issue) => issue.code))] : [],
    plansReturned: result.kind === "success" ? result.plans.length : 0,
    combinationsChecked: stats.combinationsChecked,
    branchesCut: { ...stats.branchesCut },
    lowestCourseSatisfaction: byCourse?.lowest ?? null,
    averageCourseSatisfaction: byCourse?.average ?? null,
    lowestGuestSatisfaction: satisfaction?.lowest ?? null,
    averageGuestSatisfaction: satisfaction?.average ?? null,
    topPlanKey: topDishes ? topDishes.map((dish) => dish.id).sort().join("|") : null,
    topPlanDishes: topDishes?.length ?? null,
    topPlanCostCents: topPlan?.estimatedCostCents ?? null,
    topPlanHasDishSomeoneCannotEat: topDishes
      ? topDishes.some((dish) => item.guests.some((guest) => dishPointsForGuest(dish, guest) === 0))
      : null,
    budgetUsePercent: topPlan && budget !== undefined ? (topPlan.estimatedCostCents * 100) / budget : null,
    variety: result.kind === "success" ? varietyOf(result.plans) : null,
    runtimeMs: median(durations)!,
    resultDigest
  };
}

function known(values: Array<number | null>): number[] {
  return values.filter((value): value is number => value !== null);
}

/** Boils the measurements of one format down to the numbers that get saved. */
export function summarizeFormat(eventType: EventType, measurements: CaseMeasurement[]): FormatSummary {
  const solved = measurements.filter((item) => item.planFound);
  const combinations = measurements.map((item) => item.combinationsChecked);
  const runtimes = measurements.map((item) => item.runtimeMs);
  const lowest = known(measurements.map((item) => item.lowestGuestSatisfaction));
  const lowestByCourse = known(measurements.map((item) => item.lowestCourseSatisfaction));
  const budgetUse = known(measurements.map((item) => item.budgetUsePercent));
  const varieties = measurements.flatMap((item) => (item.variety ? [item.variety] : []));
  const shareOfRooms = (counts: (variety: MenuVariety) => boolean): ShareOfRooms => {
    const rooms = varieties.filter(counts).length;
    return { rooms, percent: varieties.length === 0 ? null : rounded((rooms * 100) / varieties.length, 1) };
  };

  const noSolutionReasons: Partial<Record<NoSolutionIssueCode, number>> = {};
  for (const reason of measurements.flatMap((item) => item.noSolutionReasons).sort()) {
    noSolutionReasons[reason] = (noSolutionReasons[reason] ?? 0) + 1;
  }

  return {
    eventType,
    rooms: measurements.length,
    results: {
      plansFound: solved.length,
      plansFoundPercent: measurements.length === 0 ? 0 : rounded((solved.length * 100) / measurements.length, 2),
      noSolutionReasons,
      plansPerSolvedRoom: rounded(mean(solved.map((item) => item.plansReturned)), 2),
      combinationsChecked: {
        mean: rounded(mean(combinations), 1),
        median: median(combinations),
        max: combinations.length === 0 ? null : Math.max(...combinations),
        total: combinations.reduce((sum, value) => sum + value, 0)
      },
      branchesCutPerRoom: {
        budget: rounded(mean(measurements.map((item) => item.branchesCut.budget)), 1),
        coverage: rounded(mean(measurements.map((item) => item.branchesCut.coverage)), 1),
        score: rounded(mean(measurements.map((item) => item.branchesCut.score)), 1),
        similar: rounded(mean(measurements.map((item) => item.branchesCut.similar)), 1)
      },
      lowestCourseSatisfaction: {
        mean: rounded(mean(lowestByCourse), 2),
        worstRoom: lowestByCourse.length === 0 ? null : rounded(Math.min(...lowestByCourse), 2)
      },
      averageCourseSatisfaction: {
        mean: rounded(mean(known(measurements.map((item) => item.averageCourseSatisfaction))), 2)
      },
      lowestGuestSatisfaction: {
        mean: rounded(mean(lowest), 2),
        worstRoom: lowest.length === 0 ? null : rounded(Math.min(...lowest), 2)
      },
      averageGuestSatisfaction: {
        mean: rounded(mean(known(measurements.map((item) => item.averageGuestSatisfaction))), 2)
      },
      budgetUsePercent: { mean: rounded(mean(budgetUse), 2), rooms: budgetUse.length },
      variety: {
        rooms: varieties.length,
        threeSetsOfMains: shareOfRooms((variety) => variety.setsOfMains === 3),
        sameMainsEveryTime: shareOfRooms((variety) => variety.setsOfMains === 1),
        noMainTwice: shareOfRooms((variety) => variety.noMainTwice),
        threeDrinks: shareOfRooms((variety) => variety.drinks === 3),
        dishes: rounded(mean(varieties.map((variety) => variety.dishes)), 2)
      },
      outputDigest: digestOf(measurements.map((item) => `${item.caseId}:${item.resultDigest}`).join("\n"))
    },
    timing: {
      medianMs: rounded(median(runtimes), 3),
      p95Ms: rounded(percentile(runtimes, 0.95), 3),
      maxMs: runtimes.length === 0 ? null : rounded(Math.max(...runtimes), 3),
      totalMs: rounded(runtimes.reduce((sum, value) => sum + value, 0), 3)
    }
  };
}

/**
 * Measures several engines on the same made-up rooms in one go and returns what
 * was recorded for every room. The engines take turns going first, room by
 * room, so none always runs on a warmer or a busier machine than the others.
 */
export function measureCasesAcrossEngines<Name extends string>(
  engines: Record<Name, MeasurableMenuEngine>,
  eventType: EventType,
  dishes: Dish[],
  options: TimingOptions & { rooms: number; baseSeed: number }
): Record<Name, CaseMeasurement[]> {
  const names = Object.keys(engines) as Name[];
  const cases = generateCases(eventType, options.rooms, options.baseSeed);
  // One untimed pass over a few rooms lets the JavaScript engine finish compiling first.
  for (const item of cases.slice(0, 10)) {
    for (const name of names) {
      engines[name]({ room: item.room, guests: item.guests, dishes });
    }
  }

  const measurements = Object.fromEntries(names.map((name) => [name, [] as CaseMeasurement[]])) as Record<Name, CaseMeasurement[]>;
  cases.forEach((item, index) => {
    for (const name of index % 2 === 0 ? names : [...names].reverse()) {
      measurements[name].push(measureCase(engines[name], item, dishes, options));
    }
  });
  return measurements;
}

/** The same, boiled down to one summary per engine. */
export function measureFormatAcrossEngines<Name extends string>(
  engines: Record<Name, MeasurableMenuEngine>,
  eventType: EventType,
  dishes: Dish[],
  options: TimingOptions & { rooms: number; baseSeed: number }
): Record<Name, FormatSummary> {
  const measurements = measureCasesAcrossEngines(engines, eventType, dishes, options);
  return Object.fromEntries(
    (Object.keys(engines) as Name[]).map((name) => [name, summarizeFormat(eventType, measurements[name])])
  ) as Record<Name, FormatSummary>;
}

/** Measures one engine on the first `rooms` made-up rooms of one format. */
export function measureFormat(
  engine: MeasurableMenuEngine,
  eventType: EventType,
  dishes: Dish[],
  options: TimingOptions & { rooms: number; baseSeed: number }
): FormatSummary {
  return measureFormatAcrossEngines({ engine }, eventType, dishes, options).engine;
}

function ratio(larger: number | null, smaller: number | null): number | null {
  return larger === null || smaller === null || smaller === 0 ? null : rounded(larger / smaller, 1);
}

/** Puts a faster engine's summary next to the reference's, for rooms measured in the same run. */
export function compareWithReference(reference: FormatSummary, candidate: FormatSummary): EngineComparison {
  return {
    eventType: reference.eventType,
    rooms: reference.rooms,
    identicalAnswers: reference.rooms === candidate.rooms && reference.results.outputDigest === candidate.results.outputDigest,
    combinationsChecked: {
      reference: reference.results.combinationsChecked.total,
      candidate: candidate.results.combinationsChecked.total,
      timesFewer: ratio(reference.results.combinationsChecked.total, candidate.results.combinationsChecked.total)
    },
    totalMs: {
      reference: reference.timing.totalMs,
      candidate: candidate.timing.totalMs,
      timesFaster: ratio(reference.timing.totalMs, candidate.timing.totalMs)
    },
    medianMs: {
      reference: reference.timing.medianMs,
      candidate: candidate.timing.medianMs,
      timesFaster: ratio(reference.timing.medianMs, candidate.timing.medianMs)
    }
  };
}

/**
 * Compares the first plan of every room under two rankings. Both lists must come
 * from the same rooms in the same order.
 */
export function compareRankings(eventType: EventType, before: CaseMeasurement[], after: CaseMeasurement[]): RankingComparison {
  if (before.length !== after.length || before.some((item, index) => item.caseId !== after[index].caseId)) {
    throw new Error("The two rankings were not measured on the same rooms.");
  }
  const pairs = before
    .map((item, index) => ({ before: item, after: after[index] }))
    .filter((pair) => pair.before.planFound && pair.after.planFound);
  const meanOf = (side: "before" | "after", pick: (item: CaseMeasurement) => number | null, decimals = 2) =>
    rounded(mean(known(pairs.map((pair) => pick(pair[side])))), decimals);
  const bothSides = (pick: (item: CaseMeasurement) => number | null, decimals = 2) => ({
    before: meanOf("before", pick, decimals),
    after: meanOf("after", pick, decimals)
  });
  const gains = pairs.map((pair) => (pair.after.lowestCourseSatisfaction ?? 0) - (pair.before.lowestCourseSatisfaction ?? 0));
  const differing = pairs.filter((pair) => pair.before.topPlanKey !== pair.after.topPlanKey).length;
  const withBudget = pairs.filter((pair) => pair.before.budgetUsePercent !== null && pair.after.budgetUsePercent !== null);

  return {
    eventType,
    rooms: before.length,
    samePlanFound: before.every((item, index) => item.planFound === after[index].planFound),
    roomsWithPlans: pairs.length,
    firstPlanDiffers: { rooms: differing, percent: pairs.length === 0 ? null : rounded((differing * 100) / pairs.length, 1) },
    leastSatisfiedGuest: {
      ...bothSides((item) => item.lowestCourseSatisfaction),
      betterRooms: gains.filter((gain) => gain > 0).length,
      sameRooms: gains.filter((gain) => gain === 0).length,
      worseRooms: gains.filter((gain) => gain < 0).length,
      gainWhereBetter: rounded(mean(gains.filter((gain) => gain > 0)), 2)
    },
    averageGuest: bothSides((item) => item.averageCourseSatisfaction),
    wholeTable: {
      lowest: bothSides((item) => item.lowestGuestSatisfaction),
      average: bothSides((item) => item.averageGuestSatisfaction)
    },
    withDishSomeoneCannotEatPercent: bothSides((item) => (item.topPlanHasDishSomeoneCannotEat ? 100 : 0), 1),
    dishesPerPlan: bothSides((item) => item.topPlanDishes),
    costCents: bothSides((item) => item.topPlanCostCents, 0),
    budgetUsePercent: {
      before: rounded(mean(known(withBudget.map((pair) => pair.before.budgetUsePercent))), 2),
      after: rounded(mean(known(withBudget.map((pair) => pair.after.budgetUsePercent))), 2),
      rooms: withBudget.length
    }
  };
}

/** Measures one format on a made-up catalog `catalogSize` times as large as the given one. */
export function measureGrowth(
  engine: MeasurableMenuEngine,
  eventType: EventType,
  dishes: Dish[],
  options: TimingOptions & { catalogSize: number; rooms: number; baseSeed: number }
): GrowthMeasurement {
  const cases = generateCases(eventType, options.rooms, options.baseSeed);
  // Warm up on the plain catalog, which is always fast.
  for (const item of cases) {
    engine({ room: item.room, guests: item.guests, dishes });
  }
  const scaled = scaleCatalog(dishes, options.catalogSize, options.baseSeed);
  const measurements = cases.map((item) => measureCase(engine, item, scaled, options));
  const combinations = measurements.map((item) => item.combinationsChecked);
  const runtimes = measurements.map((item) => item.runtimeMs);

  return {
    eventType,
    catalogSize: options.catalogSize,
    dishes: scaled.length,
    possibleMenus: countPossibleMenus(eventType, scaled),
    rooms: measurements.length,
    plansFound: measurements.filter((item) => item.planFound).length,
    combinationsChecked: {
      mean: rounded(mean(combinations), 1),
      max: combinations.length === 0 ? null : Math.max(...combinations)
    },
    timing: {
      medianMs: rounded(median(runtimes), 3),
      maxMs: runtimes.length === 0 ? null : rounded(Math.max(...runtimes), 3),
      totalMs: rounded(runtimes.reduce((sum, value) => sum + value, 0), 3)
    }
  };
}
