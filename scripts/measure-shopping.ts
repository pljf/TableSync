/**
 * Measures the shopping split on made-up shopping lists that are identical on every run.
 *
 *   npm run measure:shopping                          print the tables only
 *   npm run measure:shopping -- --out docs/evidence/shopping/fair-split.json --label fair-split
 *   npm run measure:shopping -- --rooms 40 --skip-exact                      a quick look
 *
 * Three methods answer "who buys what" for the same lists in the same process:
 *   - greedy: the split the app used before (tests/reference/shopping-greedy.ts);
 *   - fair split: the app's split (src/lib/shopping-engine/assign-items.ts);
 *   - exact: the best possible split, by dynamic programming over sets of items,
 *     only for lists of at most 16 priced items (tests/reference/shopping-exact.ts).
 * All three keep the same rules and are judged by the same goal: the most items
 * placed, then the most cents placed, then the smallest distance from the fair
 * shares (equal dollars per volunteer, within each volunteer's limit).
 *
 * The lists come from the seeded rooms of the menu measurements: the app's menu
 * engine picks each room's plans and the first plan becomes a shopping list.
 * Two workloads use the same lists: guests as generated, and every volunteer with
 * a limit (scripts/lib/shopping-measurement/cases.ts explains both).
 *
 * Every answer is checked against the rules of the shopping split, and nothing may
 * beat the exact solver; the script stops with an error otherwise.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import type { EventType } from "../src/lib/domain";
import { eventFormatLabel } from "../src/lib/event-formats";
import { dishCatalog, eventTypes } from "../src/lib/seed-data";
import { POOL_LIMIT } from "../src/lib/shopping-engine/assign-items";
import { EXACT_ITEM_LIMIT } from "../tests/reference/shopping-exact";
import { DEFAULT_BASE_SEED, workloadProfile } from "./lib/measurement/guest-groups";
import {
  generateShoppingCases,
  shoppingWorkloadProfile,
  shoppingWorkloads,
  type ShoppingCaseSet,
  type ShoppingWorkload
} from "./lib/shopping-measurement/cases";
import {
  measureShoppingCases,
  roomCounts,
  shoppingMethods,
  summarizeShopping,
  type ShoppingCaseMeasurement,
  type ShoppingSummary
} from "./lib/shopping-measurement/measure";

const defaults = { rooms: 300, repeats: 5 };

const workloadDescriptions: Record<ShoppingWorkload, string> = {
  "as-generated": "guests as the room generator made them: half of them gave no limit",
  "every-volunteer-limited": "the same rooms and lists, but a guest who gave no limit gets one, drawn like the others'"
};

const { values: flags } = parseArgs({
  options: {
    rooms: { type: "string" },
    repeats: { type: "string" },
    seed: { type: "string" },
    formats: { type: "string" },
    workloads: { type: "string" },
    "skip-exact": { type: "boolean" },
    label: { type: "string" },
    out: { type: "string" },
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

function oneOf<Name extends string>(flag: string, value: string | undefined, known: readonly Name[], normalize: (text: string) => string): Name[] {
  if (value === undefined) {
    return [...known];
  }
  const asked = value.split(",").map((name) => normalize(name.trim()));
  const unknown = asked.filter((name) => !known.some((entry) => entry === name));
  if (unknown.length > 0) {
    throw new Error(`--${flag} only accepts ${known.join(", ")}; received "${value}".`);
  }
  // Always in the same order, whatever order they were asked for in.
  return known.filter((name) => asked.includes(name));
}

function formatNumber(value: number | null, decimals = 0): string {
  return value === null ? "-" : value.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

function formatPercent(value: number | null): string {
  return value === null ? "-" : `${formatNumber(value, 2)}%`;
}

function formatDollars(cents: number | null): string {
  return cents === null ? "-" : `$${formatNumber(cents / 100, 2)}`;
}

function formatMs(value: number | null): string {
  return value === null ? "-" : `${formatNumber(value, value < 1 ? 3 : value < 100 ? 1 : 0)} ms`;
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

function printHelp(): void {
  console.log(
    [
      "Usage: npm run measure:shopping -- [options]",
      "",
      `  --rooms N         seeded rooms per meal format (default ${defaults.rooms}); a room becomes a list when it has a plan, a volunteer and groceries`,
      `  --repeats N       timed runs per list for greedy and the fair split; the median is kept (default ${defaults.repeats})`,
      `  --seed N          base seed for rooms, claimed dishes and added limits (default ${DEFAULT_BASE_SEED})`,
      `  --formats LIST    meal formats to measure (default ${eventTypes.join(",")})`,
      `  --workloads LIST  any of ${shoppingWorkloads.join(", ")} (default both)`,
      "  --skip-exact      do not run the exact solver",
      "  --label TEXT      name stored in the results file, such as fair-split",
      "  --out FILE        also save the results as JSON"
    ].join("\n")
  );
}

type Part = { name: string; rooms: ReturnType<typeof roomCounts>; summary: ShoppingSummary };

function printWorkload(workload: ShoppingWorkload, parts: Part[], ranExact: boolean): void {
  console.log(`\nWorkload "${workload}": ${workloadDescriptions[workload]}\n`);

  const widths = [8, 11, 6, 20, 20, 12, 14, 22];
  printRow(["Format", "Method", "Lists", "Items placed", "Cents placed", "Everything", "Fairness gap", "Time per list"], widths);
  printRow(["", "", "", "", "", "placed", "mean per list", "median / 95% under"], widths);
  for (const { name, summary } of parts) {
    const { results, timing } = summary;
    const rows = [
      { method: shoppingMethods.greedy.shortLabel, lists: results.lists, result: results.greedy, time: timing.greedy },
      { method: shoppingMethods["fair-split"].shortLabel, lists: results.lists, result: results.fairSplit, time: timing.fairSplit },
      ...(results.againstExact && timing.exact
        ? [{ method: shoppingMethods.exact.shortLabel, lists: results.againstExact.listsSmallEnough, result: results.againstExact.exact, time: timing.exact }]
        : [])
    ];
    rows.forEach((row, index) => {
      printRow(
        [
          index === 0 ? name : "",
          row.method,
          formatNumber(row.lists),
          `${formatNumber(row.result.itemsPlaced)} (${formatPercent(row.result.itemsPlacedPercent)})`,
          `${formatDollars(row.result.centsPlaced)} (${formatPercent(row.result.centsPlacedPercent)})`,
          formatNumber(row.result.listsWithEverythingPlaced),
          formatDollars(row.result.fairnessGapCents.mean),
          `${formatMs(row.time.medianMs)} / ${formatMs(row.time.p95Ms)}`
        ],
        widths
      );
    });
  }
  if (ranExact) {
    console.log(`\n  The exact rows cover only the lists of at most ${EXACT_ITEM_LIMIT} priced items, so their totals are not comparable with the rows above them.`);
  }

  console.log("\nFair split against greedy, list by list\n");
  const versusWidths = [8, 6, 11, 22, 12, 6, 6, 34];
  printRow(["Format", "Lists", "More items", "Same items, more cents", "Only fairer", "Same", "Worse", "Fairness gap where both place the same"], versusWidths);
  for (const { name, summary } of parts) {
    const versus = summary.results.fairSplitAgainstGreedy;
    printRow(
      [
        name,
        formatNumber(summary.results.lists),
        formatNumber(versus.moreItems),
        formatNumber(versus.sameItemsMoreCents),
        formatNumber(versus.onlyFairer),
        formatNumber(versus.same),
        formatNumber(versus.worse),
        `${formatDollars(versus.whereBothPlaceTheSame.greedyGapCents)} -> ${formatDollars(versus.whereBothPlaceTheSame.fairSplitGapCents)} (${formatNumber(versus.whereBothPlaceTheSame.lists)} lists)`
      ],
      versusWidths
    );
  }

  if (!ranExact) {
    return;
  }
  console.log(`\nAgainst the exact answer, on lists of at most ${EXACT_ITEM_LIMIT} priced items\n`);
  const exactWidths = [8, 11, 11, 24, 12, 16, 12, 22];
  printRow(["Format", "Small lists", "Method", "Equals the exact answer", "Fewer items", "Fewer cents", "Less fair", "Extra gap when less fair"], exactWidths);
  printRow(["", "", "", "", "", "(same items)", "(only)", "median / largest"], exactWidths);
  for (const { name, summary } of parts) {
    const exact = summary.results.againstExact;
    if (!exact) {
      continue;
    }
    ([["greedy", exact.greedy], ["fair-split", exact.fairSplit]] as const).forEach(([method, row], index) => {
      printRow(
        [
          index === 0 ? name : "",
          index === 0 ? `${formatNumber(exact.listsSmallEnough)} of ${formatNumber(summary.results.lists)}` : "",
          shoppingMethods[method].shortLabel,
          `${formatNumber(row.equal)} (${formatPercent(row.equalPercent)})`,
          formatNumber(row.fewerItems),
          formatNumber(row.sameItemsFewerCents),
          formatNumber(row.onlyLessFair),
          `${formatDollars(row.extraGapCents.median)} / ${formatDollars(row.extraGapCents.max)}`
        ],
        exactWidths
      );
    });
  }
}

function main(): void {
  if (flags.help) {
    printHelp();
    return;
  }
  const rooms = wholeNumber("rooms", flags.rooms, defaults.rooms);
  const repeats = wholeNumber("repeats", flags.repeats, defaults.repeats);
  const baseSeed = wholeNumber("seed", flags.seed, DEFAULT_BASE_SEED, 0);
  const formats: EventType[] = oneOf("formats", flags.formats, eventTypes, (text) => text.toUpperCase());
  const workloads: ShoppingWorkload[] = oneOf("workloads", flags.workloads, shoppingWorkloads, (text) => text.toLowerCase());
  const withExact = !flags["skip-exact"];
  const startedAt = new Date();

  console.log(`Methods: ${(withExact ? ["greedy", "fair-split", "exact"] as const : ["greedy", "fair-split"] as const).map((name) => shoppingMethods[name].label).join("; ")}`);
  console.log(`Seed ${baseSeed}, ${rooms} seeded rooms per format; greedy and the fair split are timed ${repeats} times per list (median kept), the exact solver once`);
  console.log("The rooms, guests, limits and claimed dishes are made up. They describe this test workload, not real usage.");

  const saved: Record<string, unknown> = {};
  for (const workload of workloads) {
    const sets: ShoppingCaseSet[] = [];
    const everything: ShoppingCaseMeasurement[] = [];
    const parts: Part[] = [];
    for (const eventType of formats) {
      const set = generateShoppingCases(eventType, rooms, workload, baseSeed);
      const measurements = measureShoppingCases(set.cases, { repeats, withExact });
      sets.push(set);
      everything.push(...measurements);
      parts.push({ name: eventFormatLabel(eventType), rooms: roomCounts([set]), summary: summarizeShopping(measurements) });
    }
    const all: Part = { name: "All", rooms: roomCounts(sets), summary: summarizeShopping(everything) };
    printWorkload(workload, [...parts, all], withExact);
    saved[workload] = {
      description: workloadDescriptions[workload],
      all: { rooms: all.rooms, ...all.summary },
      formats: parts.map((part, index) => ({ eventType: formats[index], rooms: part.rooms, ...part.summary }))
    };
  }

  if (!flags.out) {
    console.log("\nNothing was saved. Add --out FILE to keep these results.");
    return;
  }
  const git = gitState();
  if (git.uncommittedChanges) {
    console.log("\nWarning: the working tree has uncommitted changes, so the recorded commit does not describe exactly what was measured.");
  }
  const document = {
    meta: {
      schema: 1,
      label: flags.label ?? "unnamed",
      methods: Object.fromEntries(
        (withExact ? (["greedy", "fair-split", "exact"] as const) : (["greedy", "fair-split"] as const)).map((name) => [name, shoppingMethods[name].label])
      ),
      goal: [
        "1. the most items placed",
        "2. then the most cents placed",
        "3. then the smallest distance from the fair shares: equal dollars per volunteer, within each volunteer's limit"
      ],
      generatedAt: startedAt.toISOString(),
      ...git,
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
        timedRunsPerList: repeats,
        exactSolverTimedRunsPerList: withExact ? 1 : 0,
        exactItemLimit: EXACT_ITEM_LIMIT,
        fairSplitPoolLimit: POOL_LIMIT
      },
      catalogDishes: dishCatalog.length,
      howToRead: [
        "Rooms, guests, limits and claimed Potluck dishes are made up from a fixed seed. They describe this test workload, not real usage.",
        "A seeded room becomes a shopping list when the menu engine finds a plan for it, at least one guest can bring groceries and the list is not empty. 'rooms' says how many rooms did not.",
        "Everything under 'results' is the same on any machine for the same commit, seed and settings. Everything under 'timing' depends on the machine.",
        "All methods ran in the same process on the same lists. Greedy and the fair split took turns going first, list by list, and each was timed several times (the median is kept). The exact solver was timed once per list.",
        "'itemsPlaced' and 'centsPlaced' are totals over the lists; the percentages are of all items with a usable cost.",
        "'fairnessGapCents' is the distance from the fair shares for one list: the root mean square, in cents, of what each volunteer pays minus their fair share. 0 is perfectly fair. A fair share is the equal amount, but never above a volunteer's limit and never below what their claimed Potluck dishes already cost.",
        "A fairness gap only compares two methods directly where they placed the same items and cents; 'whereBothPlaceTheSame' and 'whereAllThreePlaceTheSame' give the gaps for exactly those lists.",
        "'fairSplitAgainstGreedy' counts lists by the first level of the goal on which the fair split is better.",
        "'againstExact' covers only lists with at most 'itemLimit' priced items. 'equal' means as good as the best possible split on all three levels of the goal; the other counts say on which level a method first falls short.",
        "'outputDigest' is one fingerprint of every split a method returned. Equal digests in two files mean exactly the same splits.",
        "'fairSplitSearch' counts the work of the fair split: rounds of improvement and searches for the closest set of costs, summed over its four starting points."
      ],
      workloadProfile,
      shoppingWorkloadProfile
    },
    workloads: saved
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
