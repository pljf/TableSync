/**
 * Measures the menu engine on made-up rooms that are identical on every run.
 *
 *   npm run measure                                   both engines, print the tables only
 *   npm run measure -- --out docs/evidence/engine/branch-and-bound.json --label branch-and-bound
 *   npm run measure -- --engine branch-and-bound --rooms 50 --skip-growth     a quick look
 *
 * Two engines can be measured: the app's branch-and-bound search, and the
 * try-everything reference kept in tests/reference. With both selected they
 * run on the same rooms in the same process, taking turns, so their times can
 * be compared, and the script reports whether every answer was identical.
 *
 * Part 1 runs every meal format on seeded guest groups with the real catalog.
 * Part 2 repeats a few rooms on larger made-up catalogs to show how the work
 * grows. The reference is not run on a size whose number of possible menus is
 * above the work limit. Every size that does run gets its own process with a
 * time and memory limit, so nothing can hang.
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
import { searchMenusExhaustively } from "../tests/reference/exhaustive-search";
import { catalogVariation, scaleCatalog } from "./lib/measurement/catalogs";
import { DEFAULT_BASE_SEED, workloadProfile } from "./lib/measurement/guest-groups";
import {
  compareWithReference,
  measureFormatAcrossEngines,
  measureGrowth,
  type EngineComparison,
  type FormatSummary,
  type GrowthMeasurement,
  type MeasurableMenuEngine
} from "./lib/measurement/menu-measurement";
import { countPossibleMenus } from "./lib/measurement/search-space";
import { rounded } from "./lib/measurement/statistics";

const engines = {
  exhaustive: {
    label: "exhaustive search (the reference: tries every combination)",
    shortLabel: "try everything",
    triesEveryCombination: true,
    run: (input) => generateMenuPlansWithStats(input, searchMenusExhaustively)
  },
  "branch-and-bound": {
    label: "branch and bound (the app's engine)",
    shortLabel: "branch and bound",
    triesEveryCombination: false,
    run: generateMenuPlansWithStats
  }
} satisfies Record<string, { label: string; shortLabel: string; triesEveryCombination: boolean; run: MeasurableMenuEngine }>;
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
      `  --engine NAME        ${engineNames.join(", ")} or both (default both)`,
      `  --rooms N            made-up rooms per meal format (default ${defaults.rooms})`,
      `  --repeats N          timed runs per room; the median is kept (default ${defaults.repeats})`,
      `  --seed N             base seed for rooms and catalogs (default ${DEFAULT_BASE_SEED})`,
      `  --formats LIST       meal formats to measure (default ${eventTypes.join(",")})`,
      `  --growth-sizes LIST  catalog sizes to try, as multiples of the real catalog (default ${defaults.growthSizes})`,
      `  --growth-rooms N     rooms per catalog size (default ${defaults.growthRooms})`,
      `  --growth-repeats N   timed runs per room in the growth part (default ${defaults.growthRepeats})`,
      `  --work-limit N       the reference is not run on a size with more possible menus than this (default ${defaults.workLimit})`,
      `  --time-limit N       seconds allowed per catalog size (default ${defaults.timeLimitSeconds})`,
      `  --memory-limit N     megabytes allowed per catalog size (default ${defaults.memoryLimitMb})`,
      "  --skip-growth        only measure the real catalog",
      "  --label TEXT         name stored in the results file, such as branch-and-bound",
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

  const selected: EngineName[] =
    flags.engine === undefined || flags.engine === "both"
      ? engineNames
      : engineNames.filter((name) => name === flags.engine);
  if (selected.length === 0) {
    throw new Error(`--engine only accepts ${engineNames.join(", ")} or both; received "${flags.engine}".`);
  }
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
  const comparing = selected.includes("exhaustive") && selected.includes("branch-and-bound");

  // Part 1: the real catalog.
  console.log(`Engines: ${selected.map((name) => engines[name].label).join("; ")}`);
  console.log(`Seed ${baseSeed}, ${rooms} made-up rooms per format, each timed ${repeats} times (median kept)\n`);

  const formatWidths = [8, 17, 11, 26, 13, 14, 12, 22];
  printRow(["Format", "Engine", "Plan found", "Combinations checked", "Lowest guest", "Average guest", "Budget used", "Time per room"], formatWidths);
  printRow(["", "", "", "mean / largest", "satisfaction", "satisfaction", "mean", "median / 95% under"], formatWidths);
  const formatsByEngine = Object.fromEntries(selected.map((name) => [name, [] as FormatSummary[]])) as Record<EngineName, FormatSummary[]>;
  for (const eventType of measuredFormats) {
    const summaries = measureFormatAcrossEngines(
      Object.fromEntries(selected.map((name) => [name, engines[name].run])) as Record<EngineName, MeasurableMenuEngine>,
      eventType,
      dishCatalog,
      { rooms, repeats, baseSeed }
    );
    for (const name of selected) {
      const { results, timing } = summaries[name];
      formatsByEngine[name].push(summaries[name]);
      printRow(
        [
          eventFormatLabel(eventType),
          engines[name].shortLabel,
          `${formatNumber(results.plansFoundPercent, 1)}%`,
          `${formatNumber(results.combinationsChecked.mean, 1)} / ${formatNumber(results.combinationsChecked.max)}`,
          formatNumber(results.lowestGuestSatisfaction.mean, 1),
          formatNumber(results.averageGuestSatisfaction.mean, 1),
          results.budgetUsePercent.mean === null ? "-" : `${formatNumber(results.budgetUsePercent.mean, 1)}%`,
          `${formatMs(timing.medianMs)} / ${formatMs(timing.p95Ms)}`
        ],
        formatWidths
      );
    }
  }

  const formatComparisons: EngineComparison[] = [];
  if (comparing) {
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

  // Part 2: larger made-up catalogs.
  const growthByEngine = Object.fromEntries(selected.map((name) => [name, [] as Array<{ eventType: EventType; points: GrowthPoint[] }>])) as Record<
    EngineName,
    Array<{ eventType: EventType; points: GrowthPoint[] }>
  >;
  if (!flags["skip-growth"]) {
    console.log(
      `\nLarger made-up catalogs: ${growthRooms} rooms per size, each timed up to ${growthRepeats} times, ` +
        `at most ${timeLimitSeconds} s and ${memoryLimitMb} MB per size;\n` +
        `the reference is not run above ${formatNumber(workLimit)} possible menus\n`
    );
    const growthWidths = [8, 17, 5, 7, 15, 26, 11, 20];
    printRow(["Format", "Engine", "Size", "Dishes", "Possible menus", "Combinations checked", "Plan found", "Time per room"], growthWidths);
    printRow(["", "", "", "", "by formula", "mean / largest", "", "median / slowest"], growthWidths);
    for (const eventType of measuredFormats) {
      for (const name of selected) {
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
  const growthComparisons = comparing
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
      schema: 2,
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
        "Equal 'outputDigest' values mean two engines returned exactly the same answers for every room; 'comparison' states this as 'identicalAnswers'.",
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
    comparison: comparing
      ? { reference: "exhaustive", candidate: "branch-and-bound", formats: formatComparisons, catalogGrowth: growthComparisons }
      : null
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
