/**
 * Measures the menu engine on made-up rooms that are identical on every run.
 *
 *   npm run measure                                   all engines, print the tables only
 *   npm run measure -- --out docs/evidence/engine/fair-ranking.json --label fair-ranking
 *   npm run measure -- --engine branch-and-bound --rooms 50 --skip-growth     a quick look
 *
 * Three engines can be measured. They all allow exactly the same menus:
 *   - branch-and-bound: the app's engine. It ranks menus by the least satisfied guest.
 *   - exhaustive: the same ranking, found by trying every combination (tests/reference).
 *   - original: the engine before the algorithm work. It tries every combination and
 *     ranks by an average of hand-weighted dish scores (tests/reference).
 * Selected engines run on the same rooms in the same process, taking turns, so
 * their times can be compared. The script reports two comparisons:
 *   - search: branch and bound against exhaustive. Same ranking, so every answer
 *     must be identical; the numbers show how much work the search saves.
 *   - ranking: branch and bound against original. Different ranking, so the
 *     numbers show what the first plan of each room gained or lost.
 *
 * Part 1 runs every meal format on seeded guest groups with the real catalog.
 * Part 2 repeats a few rooms on larger made-up catalogs to show how the work
 * grows, for the two engines that share the new ranking. An engine that tries
 * everything is not run on a size whose number of possible menus is above the
 * work limit. Every size that does run gets its own process with a time and
 * memory limit, so nothing can hang.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import type { EventType } from "../src/lib/domain";
import { eventFormatLabel } from "../src/lib/event-formats";
import { generateMenuPlansWithStats } from "../src/lib/menu-engine/generate-menu-plans";
import { satisfactionScale } from "../src/lib/menu-engine/guest-satisfaction";
import { dishCatalog, eventTypes } from "../src/lib/seed-data";
import { generateMenuPlansExhaustiveWithStats } from "../tests/reference/exhaustive-menu-plans";
import { searchMenusExhaustively } from "../tests/reference/exhaustive-search";
import { catalogVariation, scaleCatalog } from "./lib/measurement/catalogs";
import { DEFAULT_BASE_SEED, workloadProfile } from "./lib/measurement/guest-groups";
import {
  compareRankings,
  compareWithReference,
  measureCasesAcrossEngines,
  measureGrowth,
  summarizeFormat,
  type EngineComparison,
  type FormatSummary,
  type GrowthMeasurement,
  type MeasurableMenuEngine,
  type RankingComparison
} from "./lib/measurement/menu-measurement";
import { countPossibleMenus } from "../src/lib/menu-engine/search-space";
import { rounded } from "./lib/measurement/statistics";

const engines = {
  original: {
    label: "the original engine (tries every combination; ranks by an average of hand-weighted dish scores)",
    shortLabel: "original",
    triesEveryCombination: true,
    // Its growth was measured in baseline.json and branch-and-bound.json; here it is only the "before" of the ranking.
    measuredOnLargerCatalogs: false,
    run: generateMenuPlansExhaustiveWithStats
  },
  exhaustive: {
    label: "exhaustive search (tries every combination; ranks by the least satisfied guest)",
    shortLabel: "try everything",
    triesEveryCombination: true,
    measuredOnLargerCatalogs: true,
    run: (input) => generateMenuPlansWithStats(input, searchMenusExhaustively)
  },
  "branch-and-bound": {
    label: "branch and bound (the app's engine; ranks by the least satisfied guest)",
    shortLabel: "branch and bound",
    triesEveryCombination: false,
    measuredOnLargerCatalogs: true,
    run: generateMenuPlansWithStats
  }
} satisfies Record<
  string,
  { label: string; shortLabel: string; triesEveryCombination: boolean; measuredOnLargerCatalogs: boolean; run: MeasurableMenuEngine }
>;
type EngineName = keyof typeof engines;
const engineNames = Object.keys(engines) as EngineName[];

const defaults = {
  rooms: 300,
  repeats: 5,
  growthSizes: "1,2,3,4,6,8",
  growthRooms: 5,
  growthRepeats: 3,
  /** A run slower than this is timed once instead of several times. */
  singleRunAboveMs: 250,
  /** Largest number of possible menus an engine that tries them all is asked to run. */
  workLimit: 2_000_000,
  timeLimitSeconds: 120,
  memoryLimitMb: 4096
};

type GrowthPoint =
  | ({ finished: true } & GrowthMeasurement)
  | { finished: false; eventType: EventType; catalogSize: number; dishes: number; possibleMenus: number; reason: string };

type GrowthWorkerRequest = {
  engine: EngineName;
  eventType: EventType;
  catalogSize: number;
  rooms: number;
  repeats: number;
  singleRunAboveMs: number;
  baseSeed: number;
};

const { values: flags } = parseArgs({
  options: {
    engine: { type: "string" },
    rooms: { type: "string" },
    repeats: { type: "string" },
    seed: { type: "string" },
    formats: { type: "string" },
    "growth-sizes": { type: "string" },
    "growth-rooms": { type: "string" },
    "growth-repeats": { type: "string" },
    "work-limit": { type: "string" },
    "time-limit": { type: "string" },
    "memory-limit": { type: "string" },
    "skip-growth": { type: "boolean" },
    label: { type: "string" },
    out: { type: "string" },
    "growth-worker": { type: "string" },
    help: { type: "boolean" }
  }
});

function wholeNumber(name: string, value: string | undefined, fallback: number, minimum = 1): number {
  const parsed = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(parsed) || parsed < minimum) {
    throw new Error(`--${name} must be a whole number of ${minimum} or more, received "${value}".`);
  }
  return parsed;
}

function formatNumber(value: number | null, decimals = 0): string {
  return value === null
    ? "-"
    : value.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

function formatMs(value: number | null): string {
  return value === null ? "-" : `${formatNumber(value, value < 10 ? 2 : value < 100 ? 1 : 0)} ms`;
}

function formatTimes(value: number | null): string {
  return value === null ? "-" : `${formatNumber(value, value < 100 ? 1 : 0)}x`;
}

function printRow(cells: string[], widths: number[]): void {
  console.log(cells.map((cell, index) => cell.padEnd(widths[index] ?? 0)).join("  ").trimEnd());
}

function gitState(): { commit: string | null; uncommittedChanges: boolean | null } {
  try {
    const commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    const status = execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" }).trim();
    return { commit, uncommittedChanges: status.length > 0 };
  } catch {
    return { commit: null, uncommittedChanges: null };
  }
}

/** Runs one catalog size in a separate process so it can be stopped if it takes too long or too much memory. */
function runGrowthWorker(
  request: GrowthWorkerRequest,
  limits: { timeLimitSeconds: number; memoryLimitMb: number }
): { finished: true; measurement: GrowthMeasurement } | { finished: false; reason: string } {
  const child = spawnSync(
    process.execPath,
    [
      ...process.execArgv,
      `--max-old-space-size=${limits.memoryLimitMb}`,
      fileURLToPath(import.meta.url),
      "--growth-worker",
      JSON.stringify(request)
    ],
    { encoding: "utf8", timeout: limits.timeLimitSeconds * 1000, maxBuffer: 16 * 1024 * 1024 }
  );

  if (child.error && "code" in child.error && child.error.code === "ETIMEDOUT") {
    return { finished: false, reason: `stopped after the ${limits.timeLimitSeconds} s time limit` };
  }
  if (child.status !== 0) {
    return {
      finished: false,
      reason: /heap out of memory|allocation failed/i.test(child.stderr ?? "")
        ? `ran out of memory (${limits.memoryLimitMb} MB limit)`
        : `failed (${child.signal ?? `exit code ${child.status}`})`
    };
  }
  return { finished: true, measurement: JSON.parse(child.stdout.trim().split("\n").at(-1)!) as GrowthMeasurement };
}

function printHelp(): void {
  console.log(
    [
      "Usage: npm run measure -- [options]",
      "",
      `  --engine LIST        any of ${engineNames.join(", ")}, separated by commas, or all (default all)`,
      `  --rooms N            made-up rooms per meal format (default ${defaults.rooms})`,
      `  --repeats N          timed runs per room; the median is kept (default ${defaults.repeats})`,
      `  --seed N             base seed for rooms and catalogs (default ${DEFAULT_BASE_SEED})`,
      `  --formats LIST       meal formats to measure (default ${eventTypes.join(",")})`,
      `  --growth-sizes LIST  catalog sizes to try, as multiples of the real catalog (default ${defaults.growthSizes})`,
      `  --growth-rooms N     rooms per catalog size (default ${defaults.growthRooms})`,
      `  --growth-repeats N   timed runs per room in the growth part (default ${defaults.growthRepeats})`,
      `  --work-limit N       an engine that tries everything is not run on a size with more possible menus than this (default ${defaults.workLimit})`,
      `  --time-limit N       seconds allowed per catalog size (default ${defaults.timeLimitSeconds})`,
      `  --memory-limit N     megabytes allowed per catalog size (default ${defaults.memoryLimitMb})`,
      "  --skip-growth        only measure the real catalog",
      "  --label TEXT         name stored in the results file, such as fair-ranking",
      "  --out FILE           also save the results as JSON"
    ].join("\n")
  );
}

function main(): void {
  if (flags.help) {
    printHelp();
    return;
  }

  if (flags["growth-worker"]) {
    const request = JSON.parse(flags["growth-worker"]) as GrowthWorkerRequest;
    console.log(JSON.stringify(measureGrowth(engines[request.engine].run, request.eventType, dishCatalog, request)));
    return;
  }

  const asked = flags.engine === undefined || flags.engine === "all" ? engineNames : flags.engine.split(",").map((name) => name.trim());
  const unknown = asked.filter((name) => !engineNames.some((known) => known === name));
  if (unknown.length > 0) {
    throw new Error(`--engine only accepts ${engineNames.join(", ")} or all; received "${flags.engine}".`);
  }
  // Always in the same order, whatever order they were asked for in.
  const selected: EngineName[] = engineNames.filter((name) => asked.includes(name));
  const rooms = wholeNumber("rooms", flags.rooms, defaults.rooms);
  const repeats = wholeNumber("repeats", flags.repeats, defaults.repeats);
  const baseSeed = wholeNumber("seed", flags.seed, DEFAULT_BASE_SEED, 0);
  const measuredFormats = flags.formats
    ? flags.formats.split(",").map((name) => {
        const eventType = eventTypes.find((known) => known === name.trim().toUpperCase());
        if (!eventType) {
          throw new Error(`--formats only accepts ${eventTypes.join(", ")}; received "${name}".`);
        }
        return eventType;
      })
    : eventTypes;
  const growthSizes = (flags["growth-sizes"] ?? defaults.growthSizes)
    .split(",")
    .map((size) => wholeNumber("growth-sizes", size.trim(), 1))
    .sort((a, b) => a - b);
  const growthRooms = wholeNumber("growth-rooms", flags["growth-rooms"], defaults.growthRooms);
  const growthRepeats = wholeNumber("growth-repeats", flags["growth-repeats"], defaults.growthRepeats);
  const workLimit = wholeNumber("work-limit", flags["work-limit"], defaults.workLimit);
  const timeLimitSeconds = wholeNumber("time-limit", flags["time-limit"], defaults.timeLimitSeconds);
  const memoryLimitMb = wholeNumber("memory-limit", flags["memory-limit"], defaults.memoryLimitMb);
  const startedAt = new Date();
  const comparingSearch = selected.includes("exhaustive") && selected.includes("branch-and-bound");
  const comparingRanking = selected.includes("original") && selected.includes("branch-and-bound");

  // Part 1: the real catalog.
  console.log(`Engines: ${selected.map((name) => engines[name].label).join("; ")}`);
  console.log(`Seed ${baseSeed}, ${rooms} made-up rooms per format, each timed ${repeats} times (median kept)\n`);

  const formatWidths = [8, 17, 11, 26, 16, 14, 12, 22];
  printRow(["Format", "Engine", "Plan found", "Combinations checked", "Least satisfied", "Average guest", "Budget used", "Time per room"], formatWidths);
  printRow(["", "", "", "mean / largest", "guest, by course", "by course", "mean", "median / 95% under"], formatWidths);
  const formatsByEngine = Object.fromEntries(selected.map((name) => [name, [] as FormatSummary[]])) as Record<EngineName, FormatSummary[]>;
  const rankingComparisons: RankingComparison[] = [];
  for (const eventType of measuredFormats) {
    const cases = measureCasesAcrossEngines(
      Object.fromEntries(selected.map((name) => [name, engines[name].run])) as Record<EngineName, MeasurableMenuEngine>,
      eventType,
      dishCatalog,
      { rooms, repeats, baseSeed }
    );
    if (comparingRanking) {
      rankingComparisons.push(compareRankings(eventType, cases.original, cases["branch-and-bound"]));
    }
    for (const name of selected) {
      const summary = summarizeFormat(eventType, cases[name]);
      const { results, timing } = summary;
      formatsByEngine[name].push(summary);
      printRow(
        [
          eventFormatLabel(eventType),
          engines[name].shortLabel,
          `${formatNumber(results.plansFoundPercent, 1)}%`,
          `${formatNumber(results.combinationsChecked.mean, 1)} / ${formatNumber(results.combinationsChecked.max)}`,
          formatNumber(results.lowestCourseSatisfaction.mean, 1),
          formatNumber(results.averageCourseSatisfaction.mean, 1),
          results.budgetUsePercent.mean === null ? "-" : `${formatNumber(results.budgetUsePercent.mean, 1)}%`,
          `${formatMs(timing.medianMs)} / ${formatMs(timing.p95Ms)}`
        ],
        formatWidths
      );
    }
  }

  console.log("\nHow different the three offered menus are, over the rooms that get three\n");
  const varietyWidths = [8, 17, 11, 20, 20, 13, 13, 16];
  printRow(["Format", "Engine", "Rooms with", "Three different", "Same mains", "No main", "Three", "Dishes in the"], varietyWidths);
  printRow(["", "", "three menus", "sets of mains", "in all three", "twice", "drinks", "three together"], varietyWidths);
  measuredFormats.forEach((eventType, index) => {
    for (const name of selected) {
      const { variety } = formatsByEngine[name][index].results;
      printRow(
        [
          eventFormatLabel(eventType),
          engines[name].shortLabel,
          formatNumber(variety.rooms),
          `${formatNumber(variety.threeSetsOfMains.percent, 1)}%`,
          `${formatNumber(variety.sameMainsEveryTime.percent, 1)}%`,
          `${formatNumber(variety.noMainTwice.percent, 1)}%`,
          `${formatNumber(variety.threeDrinks.percent, 1)}%`,
          formatNumber(variety.dishes, 1)
        ],
        varietyWidths
      );
    }
  });

  const formatComparisons: EngineComparison[] = [];
  if (comparingSearch) {
    console.log("\nBranch and bound against trying everything, same rooms, same run\n");
    const widths = [8, 15, 30, 24, 26];
    printRow(["Format", "Same answers", "Combinations checked (total)", "Time for all rooms", "Time per room (median)"], widths);
    formatsByEngine.exhaustive.forEach((reference, index) => {
      const comparison = compareWithReference(reference, formatsByEngine["branch-and-bound"][index]);
      formatComparisons.push(comparison);
      printRow(
        [
          eventFormatLabel(comparison.eventType),
          comparison.identicalAnswers ? `all ${comparison.rooms}` : "NO, THEY DIFFER",
          `${formatNumber(comparison.combinationsChecked.reference)} -> ${formatNumber(comparison.combinationsChecked.candidate)} (${formatTimes(comparison.combinationsChecked.timesFewer)} fewer)`,
          `${formatMs(comparison.totalMs.reference)} -> ${formatMs(comparison.totalMs.candidate)} (${formatTimes(comparison.totalMs.timesFaster)})`,
          `${formatMs(comparison.medianMs.reference)} -> ${formatMs(comparison.medianMs.candidate)} (${formatTimes(comparison.medianMs.timesFaster)})`
        ],
        widths
      );
    });
  }

  if (comparingRanking) {
    const arrow = (pair: { before: number | null; after: number | null }, decimals = 1, unit = "") =>
      `${formatNumber(pair.before, decimals)}${unit} -> ${formatNumber(pair.after, decimals)}${unit}`;
    console.log("\nRanking by the least satisfied guest against the original ranking: the first plan of each room, same rooms\n");
    const widths = [8, 13, 13, 16, 22, 15, 20, 16];
    printRow(["Format", "Rooms with", "First plan", "Least satisfied", "That guest is", "Average guest", "Has a dish someone", "Budget used"], widths);
    printRow(["", "a plan", "differs", "guest, by course", "better / same / worse", "by course", "cannot eat", ""], widths);
    for (const comparison of rankingComparisons) {
      printRow(
        [
          eventFormatLabel(comparison.eventType),
          comparison.samePlanFound ? `${comparison.roomsWithPlans} (same)` : "NOT THE SAME",
          `${formatNumber(comparison.firstPlanDiffers.percent, 1)}%`,
          arrow(comparison.leastSatisfiedGuest),
          `${comparison.leastSatisfiedGuest.betterRooms} / ${comparison.leastSatisfiedGuest.sameRooms} / ${comparison.leastSatisfiedGuest.worseRooms}`,
          arrow(comparison.averageGuest),
          arrow(comparison.withDishSomeoneCannotEatPercent, 1, "%"),
          arrow(comparison.budgetUsePercent, 1, "%")
        ],
        widths
      );
    }
  }

  // Part 2: larger made-up catalogs.
  const growthByEngine = Object.fromEntries(selected.map((name) => [name, [] as Array<{ eventType: EventType; points: GrowthPoint[] }>])) as Record<
    EngineName,
    Array<{ eventType: EventType; points: GrowthPoint[] }>
  >;
  const growthEngines = selected.filter((name) => engines[name].measuredOnLargerCatalogs);
  if (!flags["skip-growth"] && growthEngines.length > 0) {
    console.log(
      `\nLarger made-up catalogs: ${growthRooms} rooms per size, each timed up to ${growthRepeats} times, ` +
        `at most ${timeLimitSeconds} s and ${memoryLimitMb} MB per size;\n` +
        `an engine that tries everything is not run above ${formatNumber(workLimit)} possible menus\n`
    );
    const growthWidths = [8, 17, 5, 7, 15, 26, 11, 20];
    printRow(["Format", "Engine", "Size", "Dishes", "Possible menus", "Combinations checked", "Plan found", "Time per room"], growthWidths);
    printRow(["", "", "", "", "by formula", "mean / largest", "", "median / slowest"], growthWidths);
    for (const eventType of measuredFormats) {
      for (const name of growthEngines) {
        const points: GrowthPoint[] = [];
        let earlierFailure = false;
        for (const catalogSize of growthSizes) {
          const dishes = dishCatalog.length * catalogSize;
          const possibleMenus = countPossibleMenus(eventType, scaleCatalog(dishCatalog, catalogSize, baseSeed));
          const describe = [eventFormatLabel(eventType), engines[name].shortLabel, `${catalogSize}x`, formatNumber(dishes), formatNumber(possibleMenus)];
          const skip = (reason: string): GrowthPoint => ({ finished: false, eventType, catalogSize, dishes, possibleMenus, reason });

          let point: GrowthPoint;
          if (engines[name].triesEveryCombination && possibleMenus > workLimit) {
            point = skip(`not run: above the limit of ${formatNumber(workLimit)} possible menus`);
          } else if (earlierFailure) {
            point = skip("not run: a smaller size already did not finish");
          } else {
            const outcome = runGrowthWorker(
              { engine: name, eventType, catalogSize, rooms: growthRooms, repeats: growthRepeats, singleRunAboveMs: defaults.singleRunAboveMs, baseSeed },
              { timeLimitSeconds, memoryLimitMb }
            );
            point = outcome.finished ? { finished: true, ...outcome.measurement } : skip(outcome.reason);
            earlierFailure = !outcome.finished;
          }
          points.push(point);
          printRow(
            point.finished
              ? [
                  ...describe,
                  `${formatNumber(point.combinationsChecked.mean, 1)} / ${formatNumber(point.combinationsChecked.max)}`,
                  `${point.plansFound} of ${point.rooms}`,
                  `${formatMs(point.timing.medianMs)} / ${formatMs(point.timing.maxMs)}`
                ]
              : [...describe, point.reason],
            growthWidths
          );
        }
        growthByEngine[name].push({ eventType, points });
      }
    }
  }

  // Where both engines finished the same catalog size: how much less work and time.
  const growthComparisons = comparingSearch
    ? growthByEngine.exhaustive.flatMap((reference, formatIndex) =>
        reference.points.flatMap((referencePoint, sizeIndex) => {
          const candidatePoint = growthByEngine["branch-and-bound"][formatIndex].points[sizeIndex];
          if (!referencePoint.finished || !candidatePoint.finished) {
            return [];
          }
          const ratio = (larger: number | null, smaller: number | null) =>
            larger === null || smaller === null || smaller === 0 ? null : rounded(larger / smaller, 1);
          return [
            {
              eventType: reference.eventType,
              catalogSize: referencePoint.catalogSize,
              possibleMenus: referencePoint.possibleMenus,
              samePlansFound: referencePoint.plansFound === candidatePoint.plansFound,
              timesFewerCombinations: ratio(referencePoint.combinationsChecked.mean, candidatePoint.combinationsChecked.mean),
              timesFasterMedian: ratio(referencePoint.timing.medianMs, candidatePoint.timing.medianMs),
              timesFasterTotal: ratio(referencePoint.timing.totalMs, candidatePoint.timing.totalMs)
            }
          ];
        })
      )
    : [];

  if (!flags.out) {
    console.log("\nNothing was saved. Add --out FILE to keep these results.");
    return;
  }

  const document = {
    meta: {
      schema: 3,
      label: flags.label ?? "unnamed",
      engines: Object.fromEntries(selected.map((name) => [name, engines[name].label])),
      generatedAt: startedAt.toISOString(),
      ...gitState(),
      machine: {
        node: process.version,
        platform: `${process.platform} ${process.arch}`,
        cpu: os.cpus()[0]?.model ?? "unknown",
        cpuCount: os.cpus().length,
        memoryGb: Math.round(os.totalmem() / 1024 ** 3)
      },
      settings: {
        baseSeed,
        roomsPerFormat: rooms,
        timedRunsPerRoom: repeats,
        growth: flags["skip-growth"]
          ? null
          : {
              catalogSizes: growthSizes,
              roomsPerSize: growthRooms,
              timedRunsPerRoom: growthRepeats,
              singleRunAboveMs: defaults.singleRunAboveMs,
              workLimitForTheReference: workLimit,
              timeLimitSeconds,
              memoryLimitMb
            }
      },
      catalogDishes: dishCatalog.length,
      howToRead: [
        "Rooms, guests and the larger catalogs are made up from a fixed seed. They describe this test workload, not real usage.",
        "Everything under 'results' is the same on any machine for the same commit, seed and settings.",
        "Everything under 'timing' depends on the machine. The engines in this file ran in the same process, taking turns room by room, so their timings can be compared with each other.",
        "Satisfaction and budget use describe the first (top-ranked) plan of each room that got a plan.",
        "'lowestCourseSatisfaction' and 'averageCourseSatisfaction' count a guest's best dish in every course of the format; this is what the app ranks plans by. 'lowestGuestSatisfaction' and 'averageGuestSatisfaction' count every dish for every guest (the whole table); earlier result files only have these.",
        "'comparison.search' puts two engines with the same ranking side by side. Equal 'outputDigest' values mean they returned exactly the same answers for every room; this is stated as 'identicalAnswers'.",
        "'comparison.ranking' puts two engines that allow the same menus but rank them differently side by side, room by room, for the rooms where both returned a plan.",
        "'possibleMenus' is computed by formula from the catalog; 'combinationsChecked' is the number of complete menus an engine actually examined.",
        "In 'catalogGrowth' each catalog size ran in its own process. A size that did not finish says why."
      ],
      workloadProfile,
      catalogVariation,
      satisfactionScale
    },
    engines: Object.fromEntries(
      selected.map((name) => [name, { label: engines[name].label, formats: formatsByEngine[name], catalogGrowth: growthByEngine[name] }])
    ),
    comparison: {
      search: comparingSearch
        ? { reference: "exhaustive", candidate: "branch-and-bound", formats: formatComparisons, catalogGrowth: growthComparisons }
        : null,
      ranking: comparingRanking ? { before: "original", after: "branch-and-bound", formats: rankingComparisons } : null
    }
  };

  const target = path.resolve(flags.out);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, `${JSON.stringify(document, null, 2)}\n`, "utf8");
  console.log(`\nSaved to ${path.relative(process.cwd(), target)}`);
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
