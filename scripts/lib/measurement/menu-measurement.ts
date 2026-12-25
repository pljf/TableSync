import { createHash } from "node:crypto";
import type { Dish, EventType, GenerateMenuInput, MenuGenerationResult, NoSolutionIssueCode } from "../../../src/lib/domain";
import { planSatisfaction } from "../../../src/lib/menu-engine/guest-satisfaction";
import type { MenuSearchStats } from "../../../src/lib/menu-engine/search-stats";
import { scaleCatalog } from "./catalogs";
import { generateCases, type MeasuredCase } from "./guest-groups";
import { countPossibleMenus } from "./search-space";
import { mean, median, percentile, rounded } from "./statistics";

/** Any menu engine that can be measured: it returns the usual result and a count of its work. */
export type MeasurableMenuEngine = (input: GenerateMenuInput) => {
  result: MenuGenerationResult;
  stats: MenuSearchStats;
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
  /** The top plan's least satisfied guest, 0 to 100. Null when there is no plan. */
  lowestGuestSatisfaction: number | null;
  /** The top plan's mean guest satisfaction, 0 to 100. Null when there is no plan. */
  averageGuestSatisfaction: number | null;
  /** The top plan's cost as a percentage of the room budget. Null without a plan or without a budget. */
  budgetUsePercent: number | null;
  /** Median wall-clock time of the repeated runs, in milliseconds. Depends on the machine. */
  runtimeMs: number;
  /** A fingerprint of the complete engine answer. Any change in the answer changes it. */
  resultDigest: string;
};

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
    branchesCutPerRoom: { budget: number | null; coverage: number | null; score: number | null };
    lowestGuestSatisfaction: { mean: number | null; worstRoom: number | null };
    averageGuestSatisfaction: { mean: number | null };
    budgetUsePercent: { mean: number | null; rooms: number };
    /** One fingerprint for every answer of this format. Two engines with the same value returned identical plans. */
    outputDigest: string;
  };
  /** Depends on the machine. Only compare timings taken in the same run. */
  timing: { medianMs: number | null; p95Ms: number | null; maxMs: number | null; totalMs: number };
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
  const satisfaction = topPlan
    ? planSatisfaction(topPlan.dishes.map(({ dish }) => dish), item.guests)
    : undefined;
  const budget = item.room.totalBudgetCents;

  return {
    caseId: item.id,
    planFound: result.kind === "success",
    noSolutionReasons: result.kind === "no-solution" ? [...new Set(result.report.issues.map((issue) => issue.code))] : [],
    plansReturned: result.kind === "success" ? result.plans.length : 0,
    combinationsChecked: stats.combinationsChecked,
    branchesCut: { ...stats.branchesCut },
    lowestGuestSatisfaction: satisfaction?.lowest ?? null,
    averageGuestSatisfaction: satisfaction?.average ?? null,
    budgetUsePercent: topPlan && budget !== undefined ? (topPlan.estimatedCostCents * 100) / budget : null,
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
  const budgetUse = known(measurements.map((item) => item.budgetUsePercent));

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
        score: rounded(mean(measurements.map((item) => item.branchesCut.score)), 1)
      },
      lowestGuestSatisfaction: {
        mean: rounded(mean(lowest), 2),
        worstRoom: lowest.length === 0 ? null : rounded(Math.min(...lowest), 2)
      },
      averageGuestSatisfaction: {
        mean: rounded(mean(known(measurements.map((item) => item.averageGuestSatisfaction))), 2)
      },
      budgetUsePercent: { mean: rounded(mean(budgetUse), 2), rooms: budgetUse.length },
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
 * Measures several engines on the same made-up rooms in one go. The engines
 * take turns going first, room by room, so neither always runs on a warmer or
 * a busier machine than the other.
 */
export function measureFormatAcrossEngines<Name extends string>(
  engines: Record<Name, MeasurableMenuEngine>,
  eventType: EventType,
  dishes: Dish[],
  options: TimingOptions & { rooms: number; baseSeed: number }
): Record<Name, FormatSummary> {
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
  return Object.fromEntries(names.map((name) => [name, summarizeFormat(eventType, measurements[name])])) as Record<Name, FormatSummary>;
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
