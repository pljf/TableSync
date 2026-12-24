/**
 * Measures the menu engine on made-up rooms that are identical on every run.
 *
 *   npm run measure                                   print the tables only
 *   npm run measure -- --out docs/evidence/engine/baseline.json --label baseline
 *   npm run measure -- --rooms 50 --skip-growth       a quick look
 *
 * Part 1 runs every meal format on seeded guest groups with the real catalog.
 * Part 2 repeats a few rooms on larger made-up catalogs to show how the work
 * grows. A catalog size is skipped when its number of possible menus is above
 * the work limit of an engine that tries them all, and every size that does run
 * gets its own process with a time and memory limit, so nothing can hang.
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
import { catalogVariation, scaleCatalog } from "./lib/measurement/catalogs";
import { DEFAULT_BASE_SEED, workloadProfile } from "./lib/measurement/guest-groups";
import {
  measureFormat,
  measureGrowth,
  type FormatSummary,
  type GrowthMeasurement,
  type MeasurableMenuEngine
} from "./lib/measurement/menu-measurement";
import { countPossibleMenus } from "./lib/measurement/search-space";

const engine: { label: string; triesEveryCombination: boolean; run: MeasurableMenuEngine } = {
  label: "exhaustive search (tries every combination)",
  triesEveryCombination: true,
  run: generateMenuPlansWithStats
};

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
  eventType: EventType;
  catalogSize: number;
  rooms: number;
  repeats: number;
  singleRunAboveMs: number;
  baseSeed: number;
};

const { values: flags } = parseArgs({
  options: {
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
      `  --rooms N            made-up rooms per meal format (default ${defaults.rooms})`,
      `  --repeats N          timed runs per room; the median is kept (default ${defaults.repeats})`,
      `  --seed N             base seed for rooms and catalogs (default ${DEFAULT_BASE_SEED})`,
      `  --formats LIST       meal formats to measure (default ${eventTypes.join(",")})`,
      `  --growth-sizes LIST  catalog sizes to try, as multiples of the real catalog (default ${defaults.growthSizes})`,
      `  --growth-rooms N     rooms per catalog size (default ${defaults.growthRooms})`,
      `  --growth-repeats N   timed runs per room in the growth part (default ${defaults.growthRepeats})`,
      `  --work-limit N       skip a size with more possible menus than this when the engine tries them all (default ${defaults.workLimit})`,
      `  --time-limit N       seconds allowed per catalog size (default ${defaults.timeLimitSeconds})`,
      `  --memory-limit N     megabytes allowed per catalog size (default ${defaults.memoryLimitMb})`,
      "  --skip-growth        only measure the real catalog",
      "  --label TEXT         name stored in the results file, such as baseline",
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
    console.log(JSON.stringify(measureGrowth(engine.run, request.eventType, dishCatalog, request)));
    return;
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

  console.log(`Menu engine: ${engine.label}`);
  console.log(`Seed ${baseSeed}, ${rooms} made-up rooms per format, each timed ${repeats} times (median kept)\n`);

  const formatWidths = [8, 11, 26, 13, 14, 12, 22];
  printRow(["Format", "Plan found", "Combinations checked", "Lowest guest", "Average guest", "Budget used", "Time per room"], formatWidths);
  printRow(["", "", "mean / largest", "satisfaction", "satisfaction", "mean", "median / 95% under"], formatWidths);
  const formats: FormatSummary[] = [];
  for (const eventType of measuredFormats) {
    const summary = measureFormat(engine.run, eventType, dishCatalog, { rooms, repeats, baseSeed });
    formats.push(summary);
    const { results, timing } = summary;
    printRow(
      [
        eventFormatLabel(eventType),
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

  const catalogGrowth: Array<{ eventType: EventType; points: GrowthPoint[] }> = [];
  if (!flags["skip-growth"]) {
    console.log(
      `\nLarger made-up catalogs: ${growthRooms} rooms per size, each timed up to ${growthRepeats} times` +
        (engine.triesEveryCombination ? `, sizes above ${formatNumber(workLimit)} possible menus are not run` : "") +
        "\n"
    );
    const growthWidths = [8, 5, 7, 15, 26, 11, 20];
    printRow(["Format", "Size", "Dishes", "Possible menus", "Combinations checked", "Plan found", "Time per room"], growthWidths);
    printRow(["", "", "", "by formula", "mean / largest", "", "median / slowest"], growthWidths);
    for (const eventType of measuredFormats) {
      const points: GrowthPoint[] = [];
      let earlierFailure = false;
      for (const catalogSize of growthSizes) {
        const dishes = dishCatalog.length * catalogSize;
        const possibleMenus = countPossibleMenus(eventType, scaleCatalog(dishCatalog, catalogSize, baseSeed));
        const describe = [eventFormatLabel(eventType), `${catalogSize}x`, formatNumber(dishes), formatNumber(possibleMenus)];
        const skip = (reason: string): GrowthPoint => ({ finished: false, eventType, catalogSize, dishes, possibleMenus, reason });

        let point: GrowthPoint;
        if (engine.triesEveryCombination && possibleMenus > workLimit) {
          point = skip(`not run: above the limit of ${formatNumber(workLimit)} possible menus`);
        } else if (earlierFailure) {
          point = skip("not run: a smaller size already did not finish");
        } else {
          const outcome = runGrowthWorker(
            { eventType, catalogSize, rooms: growthRooms, repeats: growthRepeats, singleRunAboveMs: defaults.singleRunAboveMs, baseSeed },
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
      catalogGrowth.push({ eventType, points });
    }
  }

  if (!flags.out) {
    console.log("\nNothing was saved. Add --out FILE to keep these results.");
    return;
  }

  const document = {
    meta: {
      label: flags.label ?? "unnamed",
      engine: engine.label,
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
              workLimit: engine.triesEveryCombination ? workLimit : null,
              timeLimitSeconds,
              memoryLimitMb
            }
      },
      catalogDishes: dishCatalog.length,
      howToRead: [
        "Rooms, guests and the larger catalogs are made up from a fixed seed. They describe this test workload, not real usage.",
        "Everything under 'results' is the same on any machine for the same commit, seed and settings.",
        "Everything under 'timing' depends on the machine. Only compare timings taken in the same run.",
        "Satisfaction and budget use describe the first (top-ranked) plan of each room that got a plan.",
        "Equal 'outputDigest' values mean two runs returned exactly the same answers for every room.",
        "'possibleMenus' is computed by formula from the catalog; 'combinationsChecked' is what the engine actually did."
      ],
      workloadProfile,
      catalogVariation,
      satisfactionScale
    },
    formats,
    catalogGrowth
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
